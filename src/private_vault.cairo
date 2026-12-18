//! A private copy-trading vault on STRK20, Starknet's privacy pool.
//!
//! Depositors buy shares with the base asset. The vault itself is the pool user: its holdings
//! are notes that only its pool key can open, so nobody outside sees what it owns or trades. The
//! contract mints and burns shares, prices them from a NAV a STARK proof ties to the vault's
//! notes (see `nav_reporter.cairo`), keeps the public track record, and enforces the guards the
//! chain can see: caps, NAV freshness, the leader's locked stake, a permanent loss stop and an
//! escape hatch that turns the vault into an in-kind vault if withdrawals stop being served.
//!
//! # Signature policy
//!
//! The pool lets an account validate its own transactions: before it runs a client transaction
//! for the vault, it calls `is_custom_signature_valid` here. The vault approves only one shape, a
//! single `compile_actions` call to its own pool with itself as the user and its own pool key,
//! and only these actions:
//!
//! The guardian is whoever the factory names now (see `factory.cairo`), so it can move to
//! StarkWare's Enclave without redeploying the vault.
//!
//! - Signed by the leader and the guardian together: register the viewing key, shield public
//!   balances into notes (not in escape mode), move notes between the vault's own notes, unshield
//!   to the vault's public balance, and trade.
//! - Signed by either one alone: move notes between the vault's own notes and unshield to the
//!   vault's public balance, so withdrawals and the escape hatch never depend on both.
//!
//! Withdrawals are paid from the vault's public balance by whoever is ready first: the
//! depositor, the receiver, the leader or the guardian. The contract checks the payout.
//!
//! Every note, channel and open note must be to the vault itself. External invokes are refused.
//! A trade withdraws the sold token to a fresh, undeployed shadow account of StarkWare's
//! anonymizer, runs only DEX router calls between the shared trade guard's `begin` and `end`, and
//! collects the bought token into one open note the same transaction creates for the vault. The
//! vault also checks, before signing, that trading is allowed, that the trade is within its size
//! limit, and that the leader's minimum output is within the slippage limit of Pragma's price.
//! The guard checks again at execution, against live prices.
//!
//! So even the leader and the guardian together can only move the vault's money between its own
//! notes, its own public balance and fair-priced trades.

#[starknet::contract]
pub mod PrivateVault {
    use core::num::traits::Zero;
    use openzeppelin_interfaces::erc20::{
        IERC20Dispatcher, IERC20DispatcherTrait, IERC20Metadata, IERC20MetadataDispatcher,
        IERC20MetadataDispatcherTrait,
    };
    use openzeppelin_security::reentrancyguard::ReentrancyGuardComponent;
    use openzeppelin_token::erc20::{
        ERC20Component, SafeERC20DispatcherImpl, SafeERC20DispatcherTrait,
    };
    use starknet::account::Call;
    use starknet::storage::{
        Map, MutableVecTrait, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess, Vec, VecTrait,
    };
    use starknet::{
        ContractAddress, VALIDATED, get_block_number, get_block_timestamp, get_caller_address,
        get_contract_address, get_tx_info,
    };
    use crate::approval::{actions_hash, approval_hash};
    use crate::constants::{
        BPS_DENOMINATOR, DECIMALS_OFFSET, ICUSTOM_SIGNATURE_VALIDATION_ID, MAX_TRACKED_TOKENS,
        SRC5_ID,
    };
    use crate::interfaces::account::{IAccountDispatcher, IAccountDispatcherTrait};
    use crate::interfaces::factory::{
        INavVerifierDispatcher, INavVerifierDispatcherTrait, IVaultFactoryDispatcher,
        IVaultFactoryDispatcherTrait,
    };
    use crate::interfaces::private_vault::{
        IPoolSigner, IPrivateVault, IPrivateVaultNav, IPrivateVaultOperations, VaultConfig,
    };
    use crate::nav_hash::{
        TokenSnapshot, nav_output, nullifier_key_hash, snapshot_hash, tokens_hash,
    };
    use crate::prices::{Feed, OracleConfig, assert_valid_config, less_bps, quote};
    use crate::strk20::actions::{ClientAction, ComputeAndInvokeInput, WithdrawInput, identity_key};
    use crate::strk20::hashes::{channel_key, derive_public_key, note_id};
    use crate::strk20::proof_facts;
    use crate::strk20::shadow::{
        CollectPolicy, IShadowAccountAnonymizerDispatcher, IShadowAccountAnonymizerDispatcherTrait,
        OpenNote, partial_commitment,
    };
    use crate::types::{
        Checkpoint, FeeConfig, Guards, NavReport, NavSnapshot, TokenAmount, TrackRecord,
        WithdrawalRequest, WithdrawalStatus, assert_valid_fees, assert_valid_guards,
    };
    use crate::{errors, math};

    /// Signature kinds. A signature is `[kind, expires, len, ...sig]`, with a second
    /// `[len, ...sig]` for `JOINT`: the leader's first, then the guardian's.
    pub const JOINT: felt252 = 0;
    pub const LEADER_ALONE: felt252 = 1;
    pub const GUARDIAN_ALONE: felt252 = 2;

    component!(path: ERC20Component, storage: erc20, event: ERC20Event);
    component!(
        path: ReentrancyGuardComponent, storage: reentrancy_guard, event: ReentrancyGuardEvent,
    );

    #[abi(embed_v0)]
    impl ERC20Impl = ERC20Component::ERC20Impl<ContractState>;
    #[abi(embed_v0)]
    impl ERC20CamelOnlyImpl = ERC20Component::ERC20CamelOnlyImpl<ContractState>;
    impl ERC20InternalImpl = ERC20Component::InternalImpl<ContractState>;
    impl ReentrancyGuardInternalImpl = ReentrancyGuardComponent::InternalImpl<ContractState>;

    #[storage]
    struct Storage {
        #[substorage(v0)]
        erc20: ERC20Component::Storage,
        #[substorage(v0)]
        reentrancy_guard: ReentrancyGuardComponent::Storage,
        asset: ContractAddress,
        share_decimals: u8,
        leader: ContractAddress,
        factory: ContractAddress,
        pool: ContractAddress,
        anonymizer: ContractAddress,
        trade_guard: ContractAddress,
        nav_reporter: ContractAddress,
        nullifier_key_hash: felt252,
        oracle: OracleConfig,
        fee_config: FeeConfig,
        guards: Guards,
        last_fee_accrual: u64,
        tracked_tokens: Vec<ContractAddress>,
        feeds: Map<ContractAddress, Feed>,
        token_scale: Map<ContractAddress, u256>,
        routers: Vec<ContractAddress>,
        is_router: Map<ContractAddress, bool>,
        // NAV and track record.
        latest_snapshot: NavSnapshot,
        latest_proven_epoch: u64,
        checkpoints: Vec<Checkpoint>,
        track_record: TrackRecord,
        trading_halted: bool,
        // Caps.
        deposits_in_epoch: Map<u64, u256>,
        /// What withdrawals paid at the opening price, before the first proven NAV.
        withdrawn_before_proof: u256,
        net_deposited: Map<ContractAddress, u256>,
        // Leader stake.
        leader_locked_shares: u256,
        // Withdrawals and escape hatch.
        withdrawals: Map<u64, WithdrawalRequest>,
        withdrawal_count: u64,
        escape_mode: bool,
        escape_started_at: u64,
        unshield_confirmed: bool,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        #[flat]
        ERC20Event: ERC20Component::Event,
        #[flat]
        ReentrancyGuardEvent: ReentrancyGuardComponent::Event,
        Deposit: Deposit,
        LeaderStaked: LeaderStaked,
        WithdrawalRequested: WithdrawalRequested,
        WithdrawalCancelled: WithdrawalCancelled,
        WithdrawalFulfilled: WithdrawalFulfilled,
        EscapeTriggered: EscapeTriggered,
        UnshieldConfirmed: UnshieldConfirmed,
        InKindRedeemed: InKindRedeemed,
        ManagementFeeAccrued: ManagementFeeAccrued,
        SnapshotTaken: SnapshotTaken,
        NavAccepted: NavAccepted,
        TradingHalted: TradingHalted,
    }


    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct Deposit {
        #[key]
        pub sender: ContractAddress,
        #[key]
        pub receiver: ContractAddress,
        pub assets: u256,
        pub entry_fee: u256,
        pub shares: u256,
        pub epoch: u64,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct LeaderStaked {
        #[key]
        pub leader: ContractAddress,
        pub shares: u256,
        pub locked_shares: u256,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct WithdrawalRequested {
        #[key]
        pub request_id: u64,
        #[key]
        pub owner: ContractAddress,
        pub receiver: ContractAddress,
        pub shares: u256,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct WithdrawalCancelled {
        #[key]
        pub request_id: u64,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct WithdrawalFulfilled {
        #[key]
        pub request_id: u64,
        pub owed: u256,
        pub paid_value: u256,
        pub exit_fee_shares: u256,
        pub epoch: u64,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct EscapeTriggered {
        pub request_id: u64,
        pub caller: ContractAddress,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct UnshieldConfirmed {}

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct InKindRedeemed {
        #[key]
        pub owner: ContractAddress,
        pub receiver: ContractAddress,
        pub shares: u256,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct ManagementFeeAccrued {
        pub shares: u256,
        pub elapsed: u64,
    }

    /// Everything a prover needs to rebuild the snapshot: prices and public balances are public
    /// anyway, so emitting them reveals nothing.
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct SnapshotTaken {
        #[key]
        pub epoch: u64,
        pub snapshot: NavSnapshot,
        pub tokens: Span<TokenSnapshot>,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct NavAccepted {
        #[key]
        pub epoch: u64,
        pub checkpoint: Checkpoint,
        /// Hash of the reporter's message, as the proof's facts list it.
        pub message: felt252,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct TradingHalted {
        pub epoch: u64,
        pub drawdown_bps: u16,
    }


    /// Shares the leader has locked as first-loss stake cannot leave the leader's balance,
    /// except in escape mode when every holder must be able to exit.
    impl ERC20HooksImpl of ERC20Component::ERC20HooksTrait<ContractState> {
        fn before_update(
            ref self: ERC20Component::ComponentState<ContractState>,
            from: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) {
            let contract = self.get_contract();
            if from.is_zero() || from != contract.leader.read() || contract.escape_mode.read() {
                return;
            }
            let locked = contract.leader_locked_shares.read();
            let balance = self.ERC20_balances.read(from);
            assert(balance >= amount && balance - amount >= locked, errors::LEADER_STAKE_LOCKED);
        }

        fn after_update(
            ref self: ERC20Component::ComponentState<ContractState>,
            from: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) {}
    }

    #[constructor]
    fn constructor(ref self: ContractState, config: VaultConfig) {
        let VaultConfig {
            name,
            symbol,
            asset,
            tokens,
            leader,
            factory,
            nullifier_key_hash,
            fee_config,
            guards,
            pool,
            anonymizer,
            trade_guard,
            nav_reporter,
            oracle,
            routers,
        } = config;
        assert(
            asset.is_non_zero()
                && leader.is_non_zero()
                && factory.is_non_zero()
                && pool.is_non_zero()
                && anonymizer.is_non_zero()
                && trade_guard.is_non_zero()
                && nav_reporter.is_non_zero(),
            errors::ZERO_ADDRESS,
        );
        // The factory checked the leader against its guardian; the signature check repeats it.
        assert(nullifier_key_hash != 0, errors::ZERO_KEY);
        assert_valid_config(oracle);
        assert(tokens.len() != 0 && *tokens.at(0).token == asset, errors::TOKEN_NOT_ALLOWED);
        assert(tokens.len().into() <= MAX_TRACKED_TOKENS, errors::TOO_MANY_TOKENS);
        assert(routers.len() != 0, errors::NO_ROUTERS);

        self.erc20.initializer(name, symbol);
        let asset_decimals = IERC20MetadataDispatcher { contract_address: asset }.decimals();
        self.share_decimals.write(asset_decimals + DECIMALS_OFFSET);
        self.asset.write(asset);
        self.leader.write(leader);
        self.factory.write(factory);
        self.pool.write(pool);
        self.anonymizer.write(anonymizer);
        self.trade_guard.write(trade_guard);
        self.nav_reporter.write(nav_reporter);
        self.nullifier_key_hash.write(nullifier_key_hash);
        self.oracle.write(oracle);
        self._set_fee_config(fee_config);
        self._set_guards(guards);
        self.last_fee_accrual.write(get_block_timestamp());

        for entry in tokens {
            let token = *entry.token;
            assert(token.is_non_zero() && *entry.pair_id != 0, errors::TOKEN_NOT_ALLOWED);
            assert(self.feeds.read(token).pair_id == 0, errors::TOKEN_ALREADY_ALLOWED);
            let decimals = IERC20MetadataDispatcher { contract_address: token }.decimals();
            self.feeds.write(token, Feed { pair_id: *entry.pair_id, token_decimals: decimals });
            self.token_scale.write(token, math::pow10(decimals));
            self.tracked_tokens.push(token);
            // The pool's `Deposit` pulls from the vault. Only a pool transaction the vault itself
            // approves can contain a `Deposit` for the vault, so this allowance is safe.
            IERC20Dispatcher { contract_address: token }
                .approve(pool, core::num::traits::Bounded::MAX);
        }
        for router in routers {
            assert((*router).is_non_zero(), errors::ZERO_ADDRESS);
            if !self.is_router.read(*router) {
                self.is_router.write(*router, true);
                self.routers.push(*router);
            }
        }
    }

    /// Share metadata. Shares use the base asset's decimals plus `DECIMALS_OFFSET`.
    #[abi(embed_v0)]
    impl ERC20MetadataImpl of IERC20Metadata<ContractState> {
        fn name(self: @ContractState) -> ByteArray {
            self.erc20.ERC20_name.read()
        }

        fn symbol(self: @ContractState) -> ByteArray {
            self.erc20.ERC20_symbol.read()
        }

        fn decimals(self: @ContractState) -> u8 {
            self.share_decimals.read()
        }
    }

    #[abi(embed_v0)]
    impl PrivateVaultImpl of IPrivateVault<ContractState> {
        fn deposit(
            ref self: ContractState, assets: u256, receiver: ContractAddress, min_shares: u256,
        ) -> u256 {
            self.reentrancy_guard.start();
            let shares = self._deposit(assets, receiver, min_shares, true);
            self.reentrancy_guard.end();
            shares
        }

        fn deposit_leader_stake(ref self: ContractState, assets: u256, min_shares: u256) -> u256 {
            self.reentrancy_guard.start();
            let leader = get_caller_address();
            assert(leader == self.leader.read(), errors::NOT_LEADER);
            let shares = self._deposit(assets, leader, min_shares, false);
            let locked = self.leader_locked_shares.read() + shares;
            self.leader_locked_shares.write(locked);
            self.emit(LeaderStaked { leader, shares, locked_shares: locked });
            self.reentrancy_guard.end();
            shares
        }

        fn request_withdrawal(
            ref self: ContractState, shares: u256, receiver: ContractAddress,
        ) -> u64 {
            self.reentrancy_guard.start();
            assert(!self.escape_mode.read(), errors::ESCAPE_MODE);
            assert(shares.is_non_zero(), errors::ZERO_AMOUNT);
            assert(receiver.is_non_zero(), errors::ZERO_ADDRESS);
            self._accrue_management_fee();

            let owner = get_caller_address();
            self.erc20._transfer(owner, get_contract_address(), shares);

            let request_id = self.withdrawal_count.read();
            self.withdrawal_count.write(request_id + 1);
            self
                .withdrawals
                .write(
                    request_id,
                    WithdrawalRequest {
                        owner,
                        receiver,
                        shares,
                        requested_at: get_block_timestamp(),
                        status: WithdrawalStatus::Pending,
                    },
                );
            self.emit(WithdrawalRequested { request_id, owner, receiver, shares });
            self.reentrancy_guard.end();
            request_id
        }

        fn cancel_withdrawal(ref self: ContractState, request_id: u64) {
            self.reentrancy_guard.start();
            let mut request = self._pending_request(request_id);
            assert(get_caller_address() == request.owner, errors::NOT_REQUEST_OWNER);
            request.status = WithdrawalStatus::Cancelled;
            self.withdrawals.write(request_id, request);
            self.erc20._transfer(get_contract_address(), request.owner, request.shares);
            self.emit(WithdrawalCancelled { request_id });
            self.reentrancy_guard.end();
        }

        fn trigger_escape(ref self: ContractState, request_id: u64) {
            assert(!self.escape_mode.read(), errors::ESCAPE_MODE);
            let request = self._pending_request(request_id);
            let now = get_block_timestamp();
            assert(
                now >= request.requested_at + self.guards.read().escape_delay,
                errors::ESCAPE_TOO_EARLY,
            );
            self.escape_mode.write(true);
            self.escape_started_at.write(now);
            self.emit(EscapeTriggered { request_id, caller: get_caller_address() });
        }

        fn redeem_in_kind(
            ref self: ContractState, shares: u256, receiver: ContractAddress,
        ) -> Array<TokenAmount> {
            self.reentrancy_guard.start();
            assert(self.escape_mode.read(), errors::NOT_ESCAPE_MODE);
            assert(self._is_in_kind_open(), errors::ESCAPE_NOT_OPEN);
            assert(shares.is_non_zero(), errors::ZERO_AMOUNT);
            assert(receiver.is_non_zero(), errors::ZERO_ADDRESS);

            // No management or exit fee in escape: holders did not choose to leave this way.
            let owner = get_caller_address();
            let payouts = self._pro_rata_public(shares, self._total_supply());
            self.erc20.burn(owner, shares);
            for payout in payouts.span() {
                if (*payout.amount).is_non_zero() {
                    IERC20Dispatcher { contract_address: *payout.token }
                        .assert_transfer(receiver, *payout.amount);
                }
            }
            self.emit(InKindRedeemed { owner, receiver, shares });
            self.reentrancy_guard.end();
            payouts
        }

        fn accrue_management_fee(ref self: ContractState) -> u256 {
            self._accrue_management_fee()
        }

        fn asset(self: @ContractState) -> ContractAddress {
            self.asset.read()
        }

        fn leader(self: @ContractState) -> ContractAddress {
            self.leader.read()
        }

        fn guardian(self: @ContractState) -> ContractAddress {
            self._guardian()
        }

        fn factory(self: @ContractState) -> ContractAddress {
            self.factory.read()
        }

        fn fee_config(self: @ContractState) -> FeeConfig {
            self.fee_config.read()
        }

        fn guards(self: @ContractState) -> Guards {
            self.guards.read()
        }

        fn tracked_tokens(self: @ContractState) -> Array<ContractAddress> {
            let mut tokens = array![];
            for i in 0..self.tracked_tokens.len() {
                tokens.append(self.tracked_tokens.at(i).read());
            }
            tokens
        }

        fn is_token_allowed(self: @ContractState, token: ContractAddress) -> bool {
            self._is_tracked(token)
        }

        fn routers(self: @ContractState) -> Array<ContractAddress> {
            let mut routers = array![];
            for i in 0..self.routers.len() {
                routers.append(self.routers.at(i).read());
            }
            routers
        }

        /// `(pool, anonymizer, trade_guard, nav_reporter)`.
        fn infrastructure(
            self: @ContractState,
        ) -> (ContractAddress, ContractAddress, ContractAddress, ContractAddress) {
            (
                self.pool.read(),
                self.anonymizer.read(),
                self.trade_guard.read(),
                self.nav_reporter.read(),
            )
        }

        fn oracle(self: @ContractState) -> OracleConfig {
            self.oracle.read()
        }

        fn leader_locked_shares(self: @ContractState) -> u256 {
            self.leader_locked_shares.read()
        }

        fn withdrawal(self: @ContractState, request_id: u64) -> WithdrawalRequest {
            self.withdrawals.read(request_id)
        }

        fn withdrawal_count(self: @ContractState) -> u64 {
            self.withdrawal_count.read()
        }

        fn total_assets(self: @ContractState) -> u256 {
            let (nav, _) = self._price_basis();
            nav
        }

        fn preview_deposit(self: @ContractState, assets: u256) -> u256 {
            let entry_fee = math::bps_of_up(assets, self.fee_config.read().entry_fee_bps);
            let (nav, supply) = self._deposit_basis();
            math::assets_to_shares(assets - entry_fee, nav, supply)
        }

        fn preview_withdrawal(self: @ContractState, shares: u256) -> u256 {
            let exit_fee_shares = math::bps_of_up(shares, self.fee_config.read().exit_fee_bps);
            // Before the first proven NAV, withdrawals are paid at the opening price.
            let (nav, supply) = self._deposit_basis();
            math::shares_to_assets(shares - exit_fee_shares, nav, supply)
        }

        fn quote(self: @ContractState, token: ContractAddress, amount: u256) -> u256 {
            assert(self._is_tracked(token), errors::TOKEN_NOT_ALLOWED);
            self._quote(token, amount, self.asset.read())
        }

        fn is_trading_allowed(self: @ContractState) -> bool {
            self._is_trading_allowed()
        }

        fn is_trading_halted(self: @ContractState) -> bool {
            self.trading_halted.read()
        }

        fn is_escape_mode(self: @ContractState) -> bool {
            self.escape_mode.read()
        }

        fn is_nav_fresh(self: @ContractState) -> bool {
            self._is_nav_fresh()
        }
    }

    #[abi(embed_v0)]
    impl PrivateVaultNavImpl of IPrivateVaultNav<ContractState> {
        fn snapshot(ref self: ContractState) -> NavSnapshot {
            self.reentrancy_guard.start();
            assert(!self.escape_mode.read(), errors::ESCAPE_MODE);
            let now = get_block_timestamp();
            let previous = self.latest_snapshot.read();
            if previous.epoch != 0 {
                let guards = self.guards.read();
                assert(
                    now >= previous.timestamp + guards.min_epoch_interval, errors::EPOCH_TOO_SOON,
                );
                // A new epoch waits for the previous one to be proven, unless that proof is
                // overdue, so caps and pricing never skip an unproven epoch silently.
                let proven = self.latest_proven_epoch.read() == previous.epoch;
                assert(
                    proven || now >= previous.timestamp + guards.max_nav_age,
                    errors::EPOCH_TOO_SOON,
                );
            }

            self._accrue_management_fee();
            let tokens = self._token_snapshots();
            let total_supply = self._total_supply();
            let epoch = previous.epoch + 1;
            let tokens_hash = tokens_hash(tokens);
            let snapshot = NavSnapshot {
                epoch,
                timestamp: now,
                block_number: get_block_number(),
                total_supply,
                tokens_hash,
                snapshot_hash: snapshot_hash(epoch, total_supply, tokens_hash),
            };
            self.latest_snapshot.write(snapshot);
            self.emit(SnapshotTaken { epoch, snapshot, tokens });
            self.reentrancy_guard.end();
            snapshot
        }

        fn submit_nav(ref self: ContractState, report: NavReport) -> Checkpoint {
            self.reentrancy_guard.start();
            let snapshot = self.latest_snapshot.read();
            assert(snapshot.epoch != 0, errors::NO_SNAPSHOT);
            assert(report.epoch == snapshot.epoch, errors::WRONG_EPOCH);
            assert(self.latest_proven_epoch.read() < report.epoch, errors::ALREADY_PROVEN);
            // The NAV is proven client-side, the way STRK20 proves pool actions: the reporter ran
            // in the virtual Starknet OS against the snapshot's block, and this transaction
            // carries that proof. Its facts must hold the hash of the exact message we expect.
            // Until prover access exists, the factory may name a verifier that checks the report
            // instead (demo only); zero means the proof is required.
            let output = self._expected_output(report, snapshot);
            let message = proof_facts::message_hash(self.nav_reporter.read(), output.span());
            let verifier = IVaultFactoryDispatcher { contract_address: self.factory.read() }
                .nav_verifier();
            if verifier.is_zero() {
                let facts = proof_facts::read_proof_facts();
                assert(
                    facts.base_block_number == snapshot.block_number, errors::WRONG_PROOF_BLOCK,
                );
                assert(proof_facts::proves_message(@facts, message), errors::INVALID_PROOF);
            } else {
                assert(
                    INavVerifierDispatcher { contract_address: verifier }
                        .verify(get_contract_address(), get_caller_address(), message),
                    errors::INVALID_PROOF,
                );
            }

            let checkpoint = Checkpoint {
                epoch: report.epoch,
                timestamp: snapshot.timestamp,
                nav: report.nav,
                total_supply: snapshot.total_supply,
                share_price_wad: math::share_price_wad(report.nav, snapshot.total_supply),
                holdings_commitment: report.holdings_commitment,
                proof_block: snapshot.block_number,
            };
            self.checkpoints.push(checkpoint);
            self.latest_proven_epoch.write(report.epoch);
            self._update_track_record(checkpoint);
            self.emit(NavAccepted { epoch: report.epoch, checkpoint, message });
            self.reentrancy_guard.end();
            checkpoint
        }

        fn expected_nav_output(self: @ContractState, report: NavReport) -> Array<felt252> {
            self._expected_output(report, self.latest_snapshot.read())
        }

        fn latest_snapshot(self: @ContractState) -> NavSnapshot {
            self.latest_snapshot.read()
        }

        fn latest_checkpoint(self: @ContractState) -> Checkpoint {
            let count = self.checkpoints.len();
            assert(count != 0, errors::NO_SNAPSHOT);
            self.checkpoints.at(count - 1).read()
        }

        fn checkpoint_count(self: @ContractState) -> u64 {
            self.checkpoints.len()
        }

        fn checkpoints(self: @ContractState, from: u64, count: u64) -> Array<Checkpoint> {
            let total = self.checkpoints.len();
            let mut result = array![];
            let mut i = from;
            while i < total && i < from + count {
                result.append(self.checkpoints.at(i).read());
                i += 1;
            }
            result
        }

        fn track_record(self: @ContractState) -> TrackRecord {
            self.track_record.read()
        }

        fn nav_reporter(self: @ContractState) -> ContractAddress {
            self.nav_reporter.read()
        }

        fn nullifier_key_hash(self: @ContractState) -> felt252 {
            self.nullifier_key_hash.read()
        }
    }

    #[abi(embed_v0)]
    impl PrivateVaultOperationsImpl of IPrivateVaultOperations<ContractState> {
        fn fulfill_withdrawal(
            ref self: ContractState, request_id: u64, payouts: Span<TokenAmount>,
        ) {
            self.reentrancy_guard.start();
            assert(!self.escape_mode.read(), errors::ESCAPE_MODE);
            let mut request = self._pending_request(request_id);
            let caller = get_caller_address();
            assert(
                caller == request.owner
                    || caller == request.receiver
                    || caller == self.leader.read()
                    || caller == self._guardian(),
                errors::CANNOT_PAY,
            );

            let before_first_proof = self.checkpoints.len() == 0;
            let (nav, supply, epoch) = if before_first_proof {
                // Nothing can have been traded before the first proven NAV (trading needs a
                // fresh one), so the vault is worth exactly its net deposits: the opening price.
                let (nav, supply) = self._deposit_basis();
                (nav, supply, 0)
            } else {
                // Forward pricing: a request is paid at a NAV snapshotted after it was made, so
                // nobody can request against a NAV they already know is out of date.
                let checkpoint = self.checkpoints.at(self.checkpoints.len() - 1).read();
                assert(checkpoint.timestamp >= request.requested_at, errors::NAV_TOO_OLD);
                assert(self._is_nav_fresh(), errors::STALE_NAV);
                (checkpoint.nav, checkpoint.total_supply, checkpoint.epoch)
            };

            let exit_fee_shares = math::bps_of_up(
                request.shares, self.fee_config.read().exit_fee_bps,
            );
            let net_shares = request.shares - exit_fee_shares;
            let owed = math::shares_to_assets(net_shares, nav, supply);
            if before_first_proof {
                self.withdrawn_before_proof.write(self.withdrawn_before_proof.read() + owed);
            }

            let asset = self.asset.read();
            let mut paid_value = 0;
            for payout in payouts {
                assert(self._is_tracked(*payout.token), errors::TOKEN_NOT_ALLOWED);
                paid_value += self._quote(*payout.token, *payout.amount, asset);
            }
            assert(paid_value >= owed, errors::UNDERPAID);
            let tolerance_bps = self.guards.read().payout_tolerance_bps;
            let max_paid = math::mul_div_up(
                owed, BPS_DENOMINATOR + tolerance_bps.into(), BPS_DENOMINATOR,
            );
            assert(paid_value <= max_paid, errors::OVERPAID);

            request.status = WithdrawalStatus::Fulfilled;
            self.withdrawals.write(request_id, request);
            let vault = get_contract_address();
            if exit_fee_shares.is_non_zero() {
                self.erc20._transfer(vault, self.leader.read(), exit_fee_shares);
            }
            if net_shares.is_non_zero() {
                self.erc20.burn(vault, net_shares);
            }
            let deposited = self.net_deposited.read(request.owner);
            self
                .net_deposited
                .write(request.owner, if deposited > owed {
                    deposited - owed
                } else {
                    0
                });
            for payout in payouts {
                if (*payout.amount).is_non_zero() {
                    IERC20Dispatcher { contract_address: *payout.token }
                        .assert_transfer(request.receiver, *payout.amount);
                }
            }

            self
                .emit(
                    WithdrawalFulfilled { request_id, owed, paid_value, exit_fee_shares, epoch },
                );
            self.reentrancy_guard.end();
        }

        fn confirm_unshield_complete(ref self: ContractState) {
            self._assert_guardian();
            assert(self.escape_mode.read(), errors::NOT_ESCAPE_MODE);
            self.unshield_confirmed.write(true);
            self.emit(UnshieldConfirmed {});
        }
    }

    /// What the pool calls before it runs a client transaction for the vault. See the module
    /// documentation for the policy.
    #[abi(embed_v0)]
    impl PoolSignerImpl of IPoolSigner<ContractState> {
        fn is_custom_signature_valid(
            self: @ContractState,
            calls: Span<Call>,
            additional_data: Span<felt252>,
            signature: Span<felt252>,
        ) -> felt252 {
            let vault = get_contract_address();
            assert(calls.len() == 1, errors::NOT_POOL_CALL);
            let call = *calls.at(0);
            assert(
                call.to == self.pool.read() && call.selector == selector!("compile_actions"),
                errors::NOT_POOL_CALL,
            );

            // `compile_actions(user_addr, user_private_key, actions)`.
            let calldata = call.calldata;
            assert(calldata.len() >= 2, errors::BAD_CALLDATA);
            let user: ContractAddress = (*calldata.at(0)).try_into().expect(errors::BAD_CALLDATA);
            assert(user == vault, errors::NOT_THIS_VAULT);
            let key = *calldata.at(1);
            assert(nullifier_key_hash(key) == self.nullifier_key_hash.read(), errors::WRONG_KEY);
            let encoded = calldata.slice(2, calldata.len() - 2);
            let mut reader = encoded;
            let actions: Span<ClientAction> = Serde::deserialize(ref reader)
                .expect(errors::BAD_CALLDATA);
            assert(reader.len() == 0, errors::BAD_CALLDATA);

            let kind = self._verify_signers(actions_hash(encoded), signature);
            if kind == JOINT {
                self._check_joint(vault, key, actions);
            } else {
                self._check_solo(vault, key, actions);
            }
            VALIDATED
        }

        fn is_valid_signature(
            self: @ContractState, hash: felt252, signature: Array<felt252>,
        ) -> felt252 {
            0
        }

        fn supports_interface(self: @ContractState, interface_id: felt252) -> bool {
            interface_id == SRC5_ID || interface_id == ICUSTOM_SIGNATURE_VALIDATION_ID
        }
    }

    #[generate_trait]
    impl PolicyImpl of PolicyTrait {
        /// Checks `[kind, expires, len, ...sig]` (and a second `[len, ...sig]` for `JOINT`) and
        /// returns the kind. Each signer's account checks its own SNIP-12 approval of `actions`.
        fn _verify_signers(
            self: @ContractState, actions: felt252, signature: Span<felt252>,
        ) -> felt252 {
            let mut reader = signature;
            let kind = *reader.pop_front().expect(errors::BAD_SIGNATURE);
            let expires: u64 = (*reader.pop_front().expect(errors::BAD_SIGNATURE))
                .try_into()
                .expect(errors::BAD_SIGNATURE);
            assert(get_block_timestamp() <= expires, errors::SIGNATURE_EXPIRED);
            let leader = self.leader.read();
            let guardian = self._guardian();
            if kind == JOINT {
                // Both signatures mean nothing if one party holds both roles.
                assert(leader != guardian, errors::SAME_SIGNERS);
                self._verify_signer(leader, actions, expires, ref reader);
                self._verify_signer(guardian, actions, expires, ref reader);
            } else if kind == LEADER_ALONE {
                self._verify_signer(leader, actions, expires, ref reader);
            } else if kind == GUARDIAN_ALONE {
                self._verify_signer(guardian, actions, expires, ref reader);
            } else {
                core::panic_with_felt252(errors::BAD_SIGNATURE);
            }
            assert(reader.len() == 0, errors::BAD_SIGNATURE);
            kind
        }

        fn _verify_signer(
            self: @ContractState,
            signer: ContractAddress,
            actions: felt252,
            expires: u64,
            ref reader: Span<felt252>,
        ) {
            let len: u32 = (*reader.pop_front().expect(errors::BAD_SIGNATURE))
                .try_into()
                .expect(errors::BAD_SIGNATURE);
            assert(len <= reader.len(), errors::BAD_SIGNATURE);
            let sig = reader.slice(0, len);
            reader = reader.slice(len, reader.len() - len);
            let mut sig_array = array![];
            sig_array.append_span(sig);
            let hash = approval_hash(
                get_tx_info().chain_id, signer, get_contract_address(), actions, expires,
            );
            let valid = IAccountDispatcher { contract_address: signer }
                .is_valid_signature(hash, sig_array);
            assert(valid == VALIDATED, errors::BAD_SIGNATURE);
        }

        /// Either signer alone may only move notes between the vault's own notes and unshield to
        /// the vault's public balance.
        fn _check_solo(
            self: @ContractState, vault: ContractAddress, key: felt252, actions: Span<ClientAction>,
        ) {
            let public_key = derive_public_key(key);
            for action in actions {
                match *action {
                    ClientAction::OpenChannel(input) => {
                        assert(input.recipient_addr == vault, errors::NOT_TO_VAULT);
                    },
                    ClientAction::OpenSubchannel(input) => {
                        self
                            ._assert_own_note(
                                vault,
                                public_key,
                                input.recipient_addr,
                                input.recipient_public_key,
                                input.token,
                            );
                    },
                    ClientAction::CreateEncNote(input) => {
                        self
                            ._assert_own_note(
                                vault,
                                public_key,
                                input.recipient_addr,
                                input.recipient_public_key,
                                input.token,
                            );
                    },
                    ClientAction::UseNote(input) => {
                        assert(self._is_tracked(input.token), errors::TOKEN_NOT_ALLOWED);
                    },
                    ClientAction::Withdraw(input) => {
                        assert(input.to_addr == vault, errors::NOT_ALLOWED_SOLO);
                        assert(self._is_tracked(input.token), errors::TOKEN_NOT_ALLOWED);
                    },
                    _ => core::panic_with_felt252(errors::NOT_ALLOWED_SOLO),
                }
            }
        }

        /// The leader and the guardian together: everything above, plus registering the viewing
        /// key, shielding public balances and one trade.
        fn _check_joint(
            self: @ContractState, vault: ContractAddress, key: felt252, actions: Span<ClientAction>,
        ) {
            let public_key = derive_public_key(key);
            let own_channel = channel_key(vault, key, vault, public_key);
            let mut open_notes: Array<felt252> = array![];
            let mut trade_in: Option<WithdrawInput> = Option::None;
            let mut trade: Option<ComputeAndInvokeInput> = Option::None;
            for action in actions {
                match *action {
                    ClientAction::SetViewingKey(_) => {},
                    ClientAction::OpenChannel(input) => {
                        assert(input.recipient_addr == vault, errors::NOT_TO_VAULT);
                    },
                    ClientAction::OpenSubchannel(input) => {
                        self
                            ._assert_own_note(
                                vault,
                                public_key,
                                input.recipient_addr,
                                input.recipient_public_key,
                                input.token,
                            );
                    },
                    ClientAction::CreateEncNote(input) => {
                        self
                            ._assert_own_note(
                                vault,
                                public_key,
                                input.recipient_addr,
                                input.recipient_public_key,
                                input.token,
                            );
                    },
                    ClientAction::CreateOpenNote(input) => {
                        self
                            ._assert_own_note(
                                vault,
                                public_key,
                                input.recipient_addr,
                                input.recipient_public_key,
                                input.token,
                            );
                        open_notes.append(note_id(own_channel, input.token, input.index));
                    },
                    ClientAction::Deposit(input) => {
                        assert(self._is_tracked(input.token), errors::TOKEN_NOT_ALLOWED);
                        assert(!self.escape_mode.read(), errors::NO_SHIELD_IN_ESCAPE);
                    },
                    ClientAction::UseNote(input) => {
                        assert(self._is_tracked(input.token), errors::TOKEN_NOT_ALLOWED);
                    },
                    ClientAction::Withdraw(input) => {
                        assert(self._is_tracked(input.token), errors::TOKEN_NOT_ALLOWED);
                        if input.to_addr != vault {
                            assert(trade_in.is_none(), errors::ONE_TRADE);
                            trade_in = Option::Some(input);
                        }
                    },
                    ClientAction::InvokeExternal(_) => core::panic_with_felt252(
                        errors::NO_EXTERNAL,
                    ),
                    ClientAction::ComputeAndInvoke(input) => {
                        assert(
                            input.contract_address == self.anonymizer.read(),
                            errors::NOT_ANONYMIZER,
                        );
                        assert(trade.is_none(), errors::ONE_TRADE);
                        trade = Option::Some(input);
                    },
                }
            }
            match (trade_in, trade) {
                (Option::None, Option::None) => {},
                (Option::Some(withdraw), Option::Some(invoke)) => {
                    self._check_trade(vault, key, withdraw, invoke, open_notes.span());
                },
                _ => core::panic_with_felt252(errors::BAD_TRADE),
            }
        }

        fn _assert_own_note(
            self: @ContractState,
            vault: ContractAddress,
            public_key: felt252,
            recipient: ContractAddress,
            recipient_public_key: felt252,
            token: ContractAddress,
        ) {
            assert(recipient == vault && recipient_public_key == public_key, errors::NOT_TO_VAULT);
            assert(self._is_tracked(token), errors::TOKEN_NOT_ALLOWED);
        }

        /// A trade sells `withdraw.amount` of `withdraw.token` from a fresh shadow account and
        /// collects what it buys into an open note of the vault's.
        fn _check_trade(
            self: @ContractState,
            vault: ContractAddress,
            key: felt252,
            withdraw: WithdrawInput,
            invoke: ComputeAndInvokeInput,
            open_notes: Span<felt252>,
        ) {
            assert(self._is_trading_allowed(), errors::TRADING_NOT_ALLOWED);

            // The shadow account must be the fresh one the anonymizer will deploy for this call.
            let compute = invoke.compute_additional_data;
            assert(compute.len() == 2, errors::BAD_SHADOW);
            let anonymizer = self.anonymizer.read();
            let nonce: u64 = (*compute.at(1)).try_into().expect(errors::BAD_SHADOW);
            let partial = partial_commitment(identity_key(vault, key, anonymizer), *compute.at(0));
            let shadows = IShadowAccountAnonymizerDispatcher { contract_address: anonymizer }
                .get_shadow_accounts(partial, nonce, nonce + 1, false);
            assert(shadows.len() == 1, errors::BAD_SHADOW);
            let shadow = *shadows.at(0);
            assert(
                !shadow.is_deployed && shadow.nonce == nonce && shadow.address == withdraw.to_addr,
                errors::BAD_SHADOW,
            );

            // What the shadow account runs, and where its proceeds go.
            let mut reader = invoke.invoke_additional_data;
            let (calls, notes): (Array<Call>, Span<OpenNote>) = Serde::deserialize(ref reader)
                .expect(errors::BAD_TRADE);
            assert(reader.len() == 0, errors::BAD_TRADE);
            let (token_in, token_out, min_out) = self._check_calls(calls.span());
            assert(token_in == withdraw.token, errors::BAD_GUARD_CALLS);
            assert(self._is_tracked(token_out) && token_out != token_in, errors::TOKEN_NOT_ALLOWED);

            assert(notes.len() == 1, errors::BAD_OPEN_NOTE);
            let note = *notes.at(0);
            let mut created = false;
            for id in open_notes {
                if *id == note.note_id {
                    created = true;
                }
            }
            assert(
                created && note.token == token_out && note.collect_policy == CollectPolicy::All,
                errors::BAD_OPEN_NOTE,
            );

            // Size and price, against what the chain can see now. The guard checks again live.
            let amount_in: u256 = withdraw.amount.into();
            let asset = self.asset.read();
            let (nav, _) = self._price_basis();
            let guards = self.guards.read();
            assert(
                self._quote(token_in, amount_in, asset)
                    * BPS_DENOMINATOR <= nav
                    * guards.max_trade_bps.into(),
                errors::TRADE_TOO_BIG,
            );
            let fair_out = self._quote(token_in, amount_in, token_out);
            assert(min_out >= less_bps(fair_out, guards.max_slippage_bps), errors::MIN_OUT_TOO_LOW);
        }

        /// `begin(token_in, token_out)`, router calls and approvals to routers, `end(min_out)`.
        fn _check_calls(
            self: @ContractState, calls: Span<Call>,
        ) -> (ContractAddress, ContractAddress, u256) {
            assert(calls.len() >= 3, errors::BAD_GUARD_CALLS);
            let guard = self.trade_guard.read();
            let first = *calls.at(0);
            let last = *calls.at(calls.len() - 1);
            assert(
                first.to == guard
                    && first.selector == selector!("begin")
                    && last.to == guard
                    && last.selector == selector!("end"),
                errors::BAD_GUARD_CALLS,
            );
            let mut reader = first.calldata;
            let (token_in, token_out): (ContractAddress, ContractAddress) = Serde::deserialize(
                ref reader,
            )
                .expect(errors::BAD_GUARD_CALLS);
            assert(reader.len() == 0, errors::BAD_GUARD_CALLS);
            let mut reader = last.calldata;
            let min_out: u256 = Serde::deserialize(ref reader).expect(errors::BAD_GUARD_CALLS);
            assert(reader.len() == 0, errors::BAD_GUARD_CALLS);

            for call in calls.slice(1, calls.len() - 2) {
                let call = *call;
                if self.is_router.read(call.to) {
                    continue;
                }
                assert(
                    call.to == token_in && call.selector == selector!("approve"), errors::BAD_ROUTE,
                );
                let mut reader = call.calldata;
                let (spender, _amount): (ContractAddress, u256) = Serde::deserialize(ref reader)
                    .expect(errors::BAD_ROUTE);
                assert(reader.len() == 0 && self.is_router.read(spender), errors::BAD_ROUTE);
            }
            (token_in, token_out, min_out)
        }
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn _total_supply(self: @ContractState) -> u256 {
            self.erc20.ERC20_total_supply.read()
        }

        fn _assert_guardian(self: @ContractState) {
            assert(get_caller_address() == self._guardian(), errors::NOT_GUARDIAN);
        }

        fn _guardian(self: @ContractState) -> ContractAddress {
            IVaultFactoryDispatcher { contract_address: self.factory.read() }.guardian()
        }

        fn _is_tracked(self: @ContractState, token: ContractAddress) -> bool {
            self.feeds.read(token).pair_id != 0
        }

        fn _pending_request(self: @ContractState, request_id: u64) -> WithdrawalRequest {
            assert(request_id < self.withdrawal_count.read(), errors::BAD_REQUEST);
            let request = self.withdrawals.read(request_id);
            assert(request.status == WithdrawalStatus::Pending, errors::NOT_PENDING);
            request
        }
        fn _deposit(
            ref self: ContractState,
            assets: u256,
            receiver: ContractAddress,
            min_shares: u256,
            apply_depositor_cap: bool,
        ) -> u256 {
            assert(!self.escape_mode.read(), errors::ESCAPE_MODE);
            assert(assets.is_non_zero(), errors::ZERO_AMOUNT);
            assert(receiver.is_non_zero(), errors::ZERO_ADDRESS);
            self._accrue_management_fee();

            let (nav, supply) = self._deposit_basis();
            // Before the first proof nothing has been traded, so the opening price holds.
            // After it, deposits need a recent NAV.
            if self.checkpoints.len() != 0 {
                assert(self._is_nav_fresh(), errors::STALE_NAV);
                assert(supply.is_zero() || nav.is_non_zero(), errors::ZERO_NAV);
            }

            let entry_fee = math::bps_of_up(assets, self.fee_config.read().entry_fee_bps);
            let net_assets = assets - entry_fee;
            let shares = math::assets_to_shares(net_assets, nav, supply);
            assert(shares.is_non_zero(), errors::ZERO_SHARES);
            assert(shares >= min_shares, errors::SLIPPAGE_EXCEEDED);

            let guards = self.guards.read();
            let epoch = self.latest_snapshot.read().epoch;
            if guards.vault_deposit_cap.is_non_zero() {
                let (proven_nav, _) = self._price_basis();
                let projected = proven_nav + self._deposits_since_checkpoint() + net_assets;
                assert(projected <= guards.vault_deposit_cap, errors::VAULT_CAP);
            }
            self.deposits_in_epoch.write(epoch, self.deposits_in_epoch.read(epoch) + net_assets);
            if apply_depositor_cap {
                let deposited = self.net_deposited.read(receiver) + net_assets;
                if guards.depositor_cap.is_non_zero() {
                    assert(deposited <= guards.depositor_cap, errors::DEPOSITOR_CAP);
                }
                self.net_deposited.write(receiver, deposited);
            }

            let sender = get_caller_address();
            let asset = IERC20Dispatcher { contract_address: self.asset.read() };
            asset.assert_transfer_from(sender, get_contract_address(), net_assets);
            if entry_fee.is_non_zero() {
                asset.assert_transfer_from(sender, self.leader.read(), entry_fee);
            }
            self.erc20.mint(receiver, shares);
            self.emit(Deposit { sender, receiver, assets, entry_fee, shares, epoch });
            shares
        }

        /// `(nav, supply)` that deposits and withdrawals are priced against: the latest
        /// checkpoint, or zero before the first proof.
        fn _price_basis(self: @ContractState) -> (u256, u256) {
            let count = self.checkpoints.len();
            if count == 0 {
                return (0, 0);
            }
            let checkpoint = self.checkpoints.at(count - 1).read();
            (checkpoint.nav, checkpoint.total_supply)
        }

        /// Net deposits made after the latest checkpoint's snapshot, which its NAV excludes.
        /// What a deposit is priced against. Before the first proven NAV the vault can't have
        /// traded (trading needs a fresh NAV), so it is worth exactly what was deposited, net of
        /// entry fees, and every early depositor gets the opening price.
        fn _deposit_basis(self: @ContractState) -> (u256, u256) {
            if self.checkpoints.len() == 0 {
                return (self._deposits_since_checkpoint(), self._total_supply());
            }
            self._price_basis()
        }

        fn _deposits_since_checkpoint(self: @ContractState) -> u256 {
            let count = self.checkpoints.len();
            let mut epoch = if count == 0 {
                0
            } else {
                self.checkpoints.at(count - 1).read().epoch
            };
            let latest = self.latest_snapshot.read().epoch;
            let mut total = 0;
            while epoch <= latest {
                total += self.deposits_in_epoch.read(epoch);
                epoch += 1;
            }
            if count == 0 {
                // Before the first proof, withdrawals are paid from these deposits.
                let withdrawn = self.withdrawn_before_proof.read();
                return if total > withdrawn {
                    total - withdrawn
                } else {
                    0
                };
            }
            total
        }

        fn _is_nav_fresh(self: @ContractState) -> bool {
            let count = self.checkpoints.len();
            if count == 0 {
                return false;
            }
            let checkpoint = self.checkpoints.at(count - 1).read();
            get_block_timestamp() <= checkpoint.timestamp + self.guards.read().max_nav_age
        }

        fn _is_trading_allowed(self: @ContractState) -> bool {
            if self.trading_halted.read() || self.escape_mode.read() {
                return false;
            }
            if !self._is_nav_fresh() {
                return false;
            }
            let supply = self._total_supply();
            if supply.is_zero() {
                return false;
            }
            let min_stake_bps: u256 = self.guards.read().min_leader_stake_bps.into();
            let locked = self.leader_locked_shares.read();
            locked * BPS_DENOMINATOR >= supply * min_stake_bps
        }

        fn _is_in_kind_open(self: @ContractState) -> bool {
            self.unshield_confirmed.read() || get_block_timestamp() >= self.escape_started_at.read()
                + self.guards.read().escape_unshield_window
        }

        fn _expected_output(
            self: @ContractState, report: NavReport, snapshot: NavSnapshot,
        ) -> Array<felt252> {
            nav_output(
                get_contract_address(),
                report.epoch,
                snapshot.snapshot_hash,
                report.nav,
                report.holdings_commitment,
                self.nullifier_key_hash.read(),
            )
        }

        fn _token_snapshots(self: @ContractState) -> Span<TokenSnapshot> {
            let asset = self.asset.read();
            let vault = get_contract_address();
            let mut tokens = array![];
            for i in 0..self.tracked_tokens.len() {
                let token = self.tracked_tokens.at(i).read();
                let scale = self.token_scale.read(token);
                let erc20 = IERC20Dispatcher { contract_address: token };
                tokens
                    .append(
                        TokenSnapshot {
                            token,
                            scale,
                            price: self._quote(token, scale, asset),
                            vault_balance: erc20.balance_of(vault),
                        },
                    );
            }
            tokens.span()
        }

        fn _update_track_record(ref self: ContractState, checkpoint: Checkpoint) {
            let mut record = self.track_record.read();
            let price = checkpoint.share_price_wad;
            if record.checkpoints == 0 {
                record.first_share_price_wad = price;
            }
            record.checkpoints += 1;
            record.latest_share_price_wad = price;
            if price > record.high_water_mark_wad {
                record.high_water_mark_wad = price;
            }
            record.drawdown_bps = math::drawdown_bps(price, record.high_water_mark_wad);
            if record.drawdown_bps > record.max_drawdown_bps {
                record.max_drawdown_bps = record.drawdown_bps;
            }
            self.track_record.write(record);

            let loss_stop_bps = self.guards.read().loss_stop_bps;
            if loss_stop_bps != 0
                && record.drawdown_bps >= loss_stop_bps
                && !self.trading_halted.read() {
                self.trading_halted.write(true);
                self
                    .emit(
                        TradingHalted {
                            epoch: checkpoint.epoch, drawdown_bps: record.drawdown_bps,
                        },
                    );
            }
        }

        /// Values `amount` of `token` in units of `quote_token`, at Pragma's prices.
        fn _quote(
            self: @ContractState,
            token: ContractAddress,
            amount: u256,
            quote_token: ContractAddress,
        ) -> u256 {
            if token == quote_token || amount.is_zero() {
                return amount;
            }
            quote(self.oracle.read(), self.feeds.read(token), amount, self.feeds.read(quote_token))
        }

        /// Each tracked token's public balance share for `shares` out of `total_supply`.
        fn _pro_rata_public(
            self: @ContractState, shares: u256, total_supply: u256,
        ) -> Array<TokenAmount> {
            let vault = get_contract_address();
            let mut amounts = array![];
            for i in 0..self.tracked_tokens.len() {
                let token = self.tracked_tokens.at(i).read();
                let balance = IERC20Dispatcher { contract_address: token }.balance_of(vault);
                amounts
                    .append(
                        TokenAmount {
                            token, amount: math::mul_div_down(balance, shares, total_supply),
                        },
                    );
            }
            amounts
        }

        fn _accrue_management_fee(ref self: ContractState) -> u256 {
            let now = get_block_timestamp();
            let last = self.last_fee_accrual.read();
            if now <= last {
                return 0;
            }
            let shares = math::management_fee_shares(
                self._total_supply(), self.fee_config.read().management_fee_bps, now - last,
            );
            self.last_fee_accrual.write(now);
            if shares.is_non_zero() {
                self.erc20.mint(self.leader.read(), shares);
                self.emit(ManagementFeeAccrued { shares, elapsed: now - last });
            }
            shares
        }


        fn _set_fee_config(ref self: ContractState, fee_config: FeeConfig) {
            assert_valid_fees(fee_config);
            self.fee_config.write(fee_config);
        }

        fn _set_guards(ref self: ContractState, guards: Guards) {
            assert_valid_guards(guards);
            self.guards.write(guards);
        }
    }
}
