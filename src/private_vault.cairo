//! A copy-trading vault whose holdings live as STRK20 privacy-pool notes.
//!
//! The vault contract never sees what the vault owns. It mints and burns shares, prices them
//! from a NAV that a STARK proof ties to the vault's notes and public balances, keeps the public
//! track record, and enforces the guards the chain can see: caps, NAV freshness, the leader's
//! locked stake, the loss stop, a timelock on configuration and an escape hatch that turns the
//! vault back into a public, in-kind vault if withdrawals stop being served.
//!
//! Notes are owned by a separate vault account (see `vault_account.cairo`), which needs both
//! the leader's and the guardian's signature to move them.

#[starknet::contract]
pub mod PrivateCopyVault {
    use core::num::traits::Zero;
    use core::poseidon::poseidon_hash_span;
    use openzeppelin_access::ownable::OwnableComponent;
    use openzeppelin_interfaces::erc20::{
        IERC20Dispatcher, IERC20DispatcherTrait, IERC20Metadata, IERC20MetadataDispatcher,
        IERC20MetadataDispatcherTrait,
    };
    use openzeppelin_security::pausable::PausableComponent;
    use openzeppelin_security::reentrancyguard::ReentrancyGuardComponent;
    use openzeppelin_token::erc20::{
        ERC20Component, SafeERC20DispatcherImpl, SafeERC20DispatcherTrait,
    };
    use starknet::storage::{
        Map, MutableVecTrait, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess, Vec, VecTrait,
    };
    use starknet::{
        ContractAddress, get_block_number, get_block_timestamp, get_caller_address,
        get_contract_address,
    };
    use crate::constants::{
        BPS_DENOMINATOR, DECIMALS_OFFSET, MAX_ENTRY_FEE_BPS, MAX_ESCAPE_DELAY,
        MAX_ESCAPE_UNSHIELD_WINDOW, MAX_EXIT_FEE_BPS, MAX_LOSS_STOP_BPS, MAX_MANAGEMENT_FEE_BPS,
        MAX_NAV_AGE, MAX_PAYOUT_TOLERANCE_BPS, MAX_TIMELOCK_DELAY, MAX_TRACKED_TOKENS,
        MIN_TIMELOCK_DELAY,
    };
    use crate::interfaces::nav_verifier::{
        INavFactRegistryDispatcher, INavFactRegistryDispatcherTrait,
    };
    use crate::interfaces::price_oracle::{IPriceOracleDispatcher, IPriceOracleDispatcherTrait};
    use crate::interfaces::private_vault::{
        IPrivateVault, IPrivateVaultAdmin, IPrivateVaultNav, IPrivateVaultOperations,
    };
    use crate::nav_hash::{TokenSnapshot, fact, nav_output, snapshot_hash, tokens_hash};
    use crate::strk20::pool::{IPrivacyPoolRootsDispatcher, IPrivacyPoolRootsDispatcherTrait};
    use crate::types::{
        Checkpoint, ConfigChange, FeeConfig, Guards, NavReport, NavSnapshot, TokenAmount,
        TrackRecord, WithdrawalRequest, WithdrawalStatus,
    };
    use crate::{errors, math};

    component!(path: ERC20Component, storage: erc20, event: ERC20Event);
    component!(path: OwnableComponent, storage: ownable, event: OwnableEvent);
    component!(path: PausableComponent, storage: pausable, event: PausableEvent);
    component!(
        path: ReentrancyGuardComponent, storage: reentrancy_guard, event: ReentrancyGuardEvent,
    );

    #[abi(embed_v0)]
    impl ERC20Impl = ERC20Component::ERC20Impl<ContractState>;
    #[abi(embed_v0)]
    impl ERC20CamelOnlyImpl = ERC20Component::ERC20CamelOnlyImpl<ContractState>;
    impl ERC20InternalImpl = ERC20Component::InternalImpl<ContractState>;

    #[abi(embed_v0)]
    impl OwnableTwoStepMixinImpl =
        OwnableComponent::OwnableTwoStepMixinImpl<ContractState>;
    impl OwnableInternalImpl = OwnableComponent::InternalImpl<ContractState>;

    #[abi(embed_v0)]
    impl PausableImpl = PausableComponent::PausableImpl<ContractState>;
    impl PausableInternalImpl = PausableComponent::InternalImpl<ContractState>;

    impl ReentrancyGuardInternalImpl = ReentrancyGuardComponent::InternalImpl<ContractState>;

    #[storage]
    struct Storage {
        #[substorage(v0)]
        erc20: ERC20Component::Storage,
        #[substorage(v0)]
        ownable: OwnableComponent::Storage,
        #[substorage(v0)]
        pausable: PausableComponent::Storage,
        #[substorage(v0)]
        reentrancy_guard: ReentrancyGuardComponent::Storage,
        asset: ContractAddress,
        share_decimals: u8,
        leader: ContractAddress,
        guardian: ContractAddress,
        treasury: ContractAddress,
        vault_account: ContractAddress,
        price_oracle: ContractAddress,
        pool_roots: ContractAddress,
        nav_verifier: ContractAddress,
        nav_program_hash: felt252,
        nullifier_key_hash: felt252,
        fee_config: FeeConfig,
        guards: Guards,
        timelock_delay: u64,
        queued_changes: Map<felt252, u64>,
        last_fee_accrual: u64,
        tracked_tokens: Vec<ContractAddress>,
        is_tracked: Map<ContractAddress, bool>,
        token_scale: Map<ContractAddress, u256>,
        // NAV and track record.
        latest_snapshot: NavSnapshot,
        latest_proven_epoch: u64,
        checkpoints: Vec<Checkpoint>,
        track_record: TrackRecord,
        trading_halted: bool,
        // Caps.
        deposits_in_epoch: Map<u64, u256>,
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
        OwnableEvent: OwnableComponent::Event,
        #[flat]
        PausableEvent: PausableComponent::Event,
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
        ReleasedToAccount: ReleasedToAccount,
        ManagementFeeAccrued: ManagementFeeAccrued,
        SnapshotTaken: SnapshotTaken,
        NavAccepted: NavAccepted,
        TradingHalted: TradingHalted,
        ChangeQueued: ChangeQueued,
        ChangeExecuted: ChangeExecuted,
        ChangeCancelled: ChangeCancelled,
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
    pub struct ReleasedToAccount {
        pub token: ContractAddress,
        pub amount: u256,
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
        pub fact: felt252,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct TradingHalted {
        pub epoch: u64,
        pub drawdown_bps: u16,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct ChangeQueued {
        #[key]
        pub id: felt252,
        pub change: ConfigChange,
        pub eta: u64,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct ChangeExecuted {
        #[key]
        pub id: felt252,
        pub change: ConfigChange,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct ChangeCancelled {
        #[key]
        pub id: felt252,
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
    fn constructor(
        ref self: ContractState,
        name: ByteArray,
        symbol: ByteArray,
        asset: ContractAddress,
        owner: ContractAddress,
        leader: ContractAddress,
        guardian: ContractAddress,
        treasury: ContractAddress,
        price_oracle: ContractAddress,
        pool_roots: ContractAddress,
        nav_verifier: ContractAddress,
        nav_program_hash: felt252,
        nullifier_key_hash: felt252,
        fee_config: FeeConfig,
        guards: Guards,
        timelock_delay: u64,
    ) {
        assert(asset.is_non_zero(), errors::ZERO_ADDRESS);
        self.ownable.initializer(owner);
        self.erc20.initializer(name, symbol);

        let asset_decimals = IERC20MetadataDispatcher { contract_address: asset }.decimals();
        self.share_decimals.write(asset_decimals + DECIMALS_OFFSET);
        self.asset.write(asset);
        self._add_token(asset);

        self._set_leader(leader);
        self._set_guardian(guardian);
        self._set_treasury(treasury);
        self._set_price_oracle(price_oracle);
        self._set_pool_roots(pool_roots);
        self._set_nav_verifier(nav_verifier, nav_program_hash);
        self.nullifier_key_hash.write(nullifier_key_hash);
        self._set_fee_config(fee_config);
        self._set_guards(guards);
        self._set_timelock_delay(timelock_delay);
        self.last_fee_accrual.write(get_block_timestamp());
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

        // Intentionally not pausable: holders can always ask to leave.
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
            let total_supply = self._total_supply();
            let payouts = self._pro_rata_public(shares, total_supply);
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
            self.guardian.read()
        }

        fn treasury(self: @ContractState) -> ContractAddress {
            self.treasury.read()
        }

        fn vault_account(self: @ContractState) -> ContractAddress {
            self.vault_account.read()
        }

        fn price_oracle(self: @ContractState) -> ContractAddress {
            self.price_oracle.read()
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
            self.is_tracked.read(token)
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
            let (nav, supply) = self._price_basis();
            math::assets_to_shares(assets - entry_fee, nav, supply)
        }

        fn preview_withdrawal(self: @ContractState, shares: u256) -> u256 {
            let exit_fee_shares = math::bps_of_up(shares, self.fee_config.read().exit_fee_bps);
            let (nav, supply) = self._price_basis();
            math::shares_to_assets(shares - exit_fee_shares, nav, supply)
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
            assert(self._is_nav_configured(), errors::NOT_CONFIGURED);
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
            assert(
                IPrivacyPoolRootsDispatcher { contract_address: self.pool_roots.read() }
                    .is_known_root(report.pool_root),
                errors::UNKNOWN_ROOT,
            );

            let output = self._expected_output(report, snapshot);
            let fact = fact(self.nav_program_hash.read(), output.span());
            assert(
                INavFactRegistryDispatcher { contract_address: self.nav_verifier.read() }
                    .is_valid_fact(fact),
                errors::INVALID_PROOF,
            );

            let checkpoint = Checkpoint {
                epoch: report.epoch,
                timestamp: snapshot.timestamp,
                nav: report.nav,
                total_supply: snapshot.total_supply,
                share_price_wad: math::share_price_wad(report.nav, snapshot.total_supply),
                holdings_commitment: report.holdings_commitment,
                pool_root: report.pool_root,
            };
            self.checkpoints.push(checkpoint);
            self.latest_proven_epoch.write(report.epoch);
            self._update_track_record(checkpoint);
            self.emit(NavAccepted { epoch: report.epoch, checkpoint, fact });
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

        fn nav_verifier(self: @ContractState) -> ContractAddress {
            self.nav_verifier.read()
        }

        fn nav_program_hash(self: @ContractState) -> felt252 {
            self.nav_program_hash.read()
        }

        fn pool_roots(self: @ContractState) -> ContractAddress {
            self.pool_roots.read()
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
            self._assert_guardian();
            assert(!self.escape_mode.read(), errors::ESCAPE_MODE);
            let mut request = self._pending_request(request_id);

            // Forward pricing: a request is paid at a NAV snapshotted after it was made, so
            // nobody can request against a NAV they already know is out of date.
            assert(self.checkpoints.len() != 0, errors::NAV_TOO_OLD);
            let checkpoint = self.checkpoints.at(self.checkpoints.len() - 1).read();
            assert(checkpoint.timestamp >= request.requested_at, errors::NAV_TOO_OLD);
            assert(self._is_nav_fresh(), errors::STALE_NAV);

            let exit_fee_shares = math::bps_of_up(
                request.shares, self.fee_config.read().exit_fee_bps,
            );
            let net_shares = request.shares - exit_fee_shares;
            let owed = math::shares_to_assets(net_shares, checkpoint.nav, checkpoint.total_supply);

            let asset = self.asset.read();
            let mut paid_value = 0;
            for payout in payouts {
                assert(self.is_tracked.read(*payout.token), errors::TOKEN_NOT_ALLOWED);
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
                self.erc20._transfer(vault, self.treasury.read(), exit_fee_shares);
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
                    WithdrawalFulfilled {
                        request_id, owed, paid_value, exit_fee_shares, epoch: checkpoint.epoch,
                    },
                );
            self.reentrancy_guard.end();
        }

        fn release_to_account(ref self: ContractState, token: ContractAddress, amount: u256) {
            self.reentrancy_guard.start();
            self._assert_guardian();
            assert(!self.escape_mode.read(), errors::ESCAPE_MODE);
            assert(self.is_tracked.read(token), errors::TOKEN_NOT_ALLOWED);
            assert(amount.is_non_zero(), errors::ZERO_AMOUNT);
            let account = self.vault_account.read();
            assert(account.is_non_zero(), errors::NO_ACCOUNT);
            IERC20Dispatcher { contract_address: token }.assert_transfer(account, amount);
            self.emit(ReleasedToAccount { token, amount });
            self.reentrancy_guard.end();
        }

        fn confirm_unshield_complete(ref self: ContractState) {
            self._assert_guardian();
            assert(self.escape_mode.read(), errors::NOT_ESCAPE_MODE);
            self.unshield_confirmed.write(true);
            self.emit(UnshieldConfirmed {});
        }
    }

    #[abi(embed_v0)]
    impl PrivateVaultAdminImpl of IPrivateVaultAdmin<ContractState> {
        fn propose_change(ref self: ContractState, change: ConfigChange) -> felt252 {
            self.ownable.assert_only_owner();
            let id = change_id(change);
            assert(self.queued_changes.read(id) == 0, errors::ALREADY_QUEUED);
            let eta = get_block_timestamp() + self.timelock_delay.read();
            self.queued_changes.write(id, eta);
            self.emit(ChangeQueued { id, change, eta });
            id
        }

        fn execute_change(ref self: ContractState, change: ConfigChange) {
            self.ownable.assert_only_owner();
            let id = change_id(change);
            let eta = self.queued_changes.read(id);
            assert(eta != 0, errors::NOT_QUEUED);
            assert(get_block_timestamp() >= eta, errors::TIMELOCK_ACTIVE);
            self.queued_changes.write(id, 0);
            self._apply_change(change);
            self.emit(ChangeExecuted { id, change });
        }

        fn cancel_change(ref self: ContractState, change: ConfigChange) {
            self.ownable.assert_only_owner();
            let id = change_id(change);
            assert(self.queued_changes.read(id) != 0, errors::NOT_QUEUED);
            self.queued_changes.write(id, 0);
            self.emit(ChangeCancelled { id });
        }

        fn change_eta(self: @ContractState, change: ConfigChange) -> u64 {
            self.queued_changes.read(change_id(change))
        }

        fn timelock_delay(self: @ContractState) -> u64 {
            self.timelock_delay.read()
        }

        fn initialize_vault_account(ref self: ContractState, vault_account: ContractAddress) {
            self.ownable.assert_only_owner();
            assert(self.vault_account.read().is_zero(), errors::ACCOUNT_ALREADY_SET);
            assert(vault_account.is_non_zero(), errors::ZERO_ADDRESS);
            self.vault_account.write(vault_account);
        }

        fn pause(ref self: ContractState) {
            self.ownable.assert_only_owner();
            self.pausable.pause();
        }

        fn unpause(ref self: ContractState) {
            self.ownable.assert_only_owner();
            self.pausable.unpause();
        }
    }

    /// Id of a queued change: the Poseidon hash of its Serde encoding.
    fn change_id(change: ConfigChange) -> felt252 {
        let mut data = array![];
        change.serialize(ref data);
        poseidon_hash_span(data.span())
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn _total_supply(self: @ContractState) -> u256 {
            self.erc20.ERC20_total_supply.read()
        }

        fn _assert_guardian(self: @ContractState) {
            assert(get_caller_address() == self.guardian.read(), errors::NOT_GUARDIAN);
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
            self.pausable.assert_not_paused();
            assert(!self.escape_mode.read(), errors::ESCAPE_MODE);
            assert(assets.is_non_zero(), errors::ZERO_AMOUNT);
            assert(receiver.is_non_zero(), errors::ZERO_ADDRESS);
            self._accrue_management_fee();

            let (nav, supply) = self._price_basis();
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
                let projected = nav + self._deposits_since_checkpoint() + net_assets;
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
                asset.assert_transfer_from(sender, self.treasury.read(), entry_fee);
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

        fn _is_nav_configured(self: @ContractState) -> bool {
            self.vault_account.read().is_non_zero()
                && self.nav_verifier.read().is_non_zero()
                && self.nav_program_hash.read() != 0
                && self.nullifier_key_hash.read() != 0
        }

        fn _is_trading_allowed(self: @ContractState) -> bool {
            if self.pausable.is_paused() || self.trading_halted.read() || self.escape_mode.read() {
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
                report.epoch,
                snapshot.snapshot_hash,
                report.pool_root,
                report.nav,
                report.holdings_commitment,
                self.nullifier_key_hash.read(),
            )
        }

        fn _token_snapshots(self: @ContractState) -> Span<TokenSnapshot> {
            let asset = self.asset.read();
            let vault = get_contract_address();
            let account = self.vault_account.read();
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
                            account_balance: erc20.balance_of(account),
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

        /// Values `amount` of `token` in units of `quote_token`.
        fn _quote(
            self: @ContractState,
            token: ContractAddress,
            amount: u256,
            quote_token: ContractAddress,
        ) -> u256 {
            if token == quote_token || amount.is_zero() {
                return amount;
            }
            IPriceOracleDispatcher { contract_address: self.price_oracle.read() }
                .quote(token, amount, quote_token)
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
                self.erc20.mint(self.treasury.read(), shares);
                self.emit(ManagementFeeAccrued { shares, elapsed: now - last });
            }
            shares
        }

        fn _apply_change(ref self: ContractState, change: ConfigChange) {
            match change {
                ConfigChange::SetLeader(leader) => {
                    // The outgoing leader's stake is released; the new leader stakes afresh.
                    self.leader_locked_shares.write(0);
                    self._set_leader(leader);
                },
                ConfigChange::SetGuardian(guardian) => self._set_guardian(guardian),
                ConfigChange::SetTreasury(treasury) => {
                    self._accrue_management_fee();
                    self._set_treasury(treasury);
                },
                ConfigChange::SetPriceOracle(oracle) => self._set_price_oracle(oracle),
                ConfigChange::SetVaultAccount(account) => {
                    assert(account.is_non_zero(), errors::ZERO_ADDRESS);
                    self.vault_account.write(account);
                },
                ConfigChange::SetPoolRoots(pool_roots) => self._set_pool_roots(pool_roots),
                ConfigChange::SetNavVerifier((verifier, program_hash)) => self
                    ._set_nav_verifier(verifier, program_hash),
                ConfigChange::SetNullifierKeyHash(hash) => self.nullifier_key_hash.write(hash),
                ConfigChange::SetFeeConfig(fee_config) => {
                    // Charge the time elapsed so far at the old rate.
                    self._accrue_management_fee();
                    self._set_fee_config(fee_config);
                },
                ConfigChange::SetGuards(guards) => self._set_guards(guards),
                ConfigChange::SetTimelockDelay(delay) => self._set_timelock_delay(delay),
                ConfigChange::AddToken(token) => self._add_token(token),
                ConfigChange::RemoveToken(token) => self._remove_token(token),
                ConfigChange::ClearLossStop => {
                    assert(self.trading_halted.read(), errors::NOT_HALTED);
                    self.trading_halted.write(false);
                    let mut record = self.track_record.read();
                    record.high_water_mark_wad = record.latest_share_price_wad;
                    record.drawdown_bps = 0;
                    self.track_record.write(record);
                },
            }
        }

        fn _add_token(ref self: ContractState, token: ContractAddress) {
            assert(token.is_non_zero(), errors::ZERO_ADDRESS);
            assert(!self.is_tracked.read(token), errors::TOKEN_ALREADY_ALLOWED);
            assert(self.tracked_tokens.len() < MAX_TRACKED_TOKENS, errors::TOO_MANY_TOKENS);
            let decimals = IERC20MetadataDispatcher { contract_address: token }.decimals();
            self.token_scale.write(token, math::pow10(decimals));
            self.tracked_tokens.push(token);
            self.is_tracked.write(token, true);
        }

        /// A token can only leave once nothing public holds it. Notes in a removed token would
        /// make every later NAV proof fail, because the program refuses to price them, so the
        /// guardian has to sell them first.
        fn _remove_token(ref self: ContractState, token: ContractAddress) {
            assert(token != self.asset.read(), errors::CANNOT_REMOVE_ASSET);
            assert(self.is_tracked.read(token), errors::TOKEN_NOT_ALLOWED);
            let erc20 = IERC20Dispatcher { contract_address: token };
            let held = erc20.balance_of(get_contract_address())
                + erc20.balance_of(self.vault_account.read());
            assert(held.is_zero(), errors::TOKEN_HAS_BALANCE);

            let last_index = self.tracked_tokens.len() - 1;
            for i in 0..self.tracked_tokens.len() {
                if self.tracked_tokens.at(i).read() == token {
                    if i != last_index {
                        let last_token = self.tracked_tokens.at(last_index).read();
                        self.tracked_tokens.at(i).write(last_token);
                    }
                    break;
                }
            }
            let _ = self.tracked_tokens.pop();
            self.is_tracked.write(token, false);
        }

        fn _set_leader(ref self: ContractState, leader: ContractAddress) {
            assert(leader.is_non_zero(), errors::ZERO_ADDRESS);
            self.leader.write(leader);
        }

        fn _set_guardian(ref self: ContractState, guardian: ContractAddress) {
            assert(guardian.is_non_zero(), errors::ZERO_ADDRESS);
            self.guardian.write(guardian);
        }

        fn _set_treasury(ref self: ContractState, treasury: ContractAddress) {
            assert(treasury.is_non_zero(), errors::ZERO_ADDRESS);
            self.treasury.write(treasury);
        }

        fn _set_price_oracle(ref self: ContractState, price_oracle: ContractAddress) {
            assert(price_oracle.is_non_zero(), errors::ZERO_ADDRESS);
            self.price_oracle.write(price_oracle);
        }

        fn _set_pool_roots(ref self: ContractState, pool_roots: ContractAddress) {
            assert(pool_roots.is_non_zero(), errors::ZERO_ADDRESS);
            self.pool_roots.write(pool_roots);
        }

        fn _set_nav_verifier(
            ref self: ContractState, verifier: ContractAddress, program_hash: felt252,
        ) {
            assert(verifier.is_non_zero(), errors::ZERO_ADDRESS);
            self.nav_verifier.write(verifier);
            self.nav_program_hash.write(program_hash);
        }

        fn _set_fee_config(ref self: ContractState, fee_config: FeeConfig) {
            assert(fee_config.entry_fee_bps <= MAX_ENTRY_FEE_BPS, errors::FEE_TOO_HIGH);
            assert(fee_config.exit_fee_bps <= MAX_EXIT_FEE_BPS, errors::FEE_TOO_HIGH);
            assert(fee_config.management_fee_bps <= MAX_MANAGEMENT_FEE_BPS, errors::FEE_TOO_HIGH);
            self.fee_config.write(fee_config);
        }

        fn _set_guards(ref self: ContractState, guards: Guards) {
            assert(
                guards.max_nav_age != 0 && guards.max_nav_age <= MAX_NAV_AGE, errors::BAD_GUARDS,
            );
            assert(guards.min_epoch_interval <= guards.max_nav_age, errors::BAD_GUARDS);
            assert(guards.loss_stop_bps <= MAX_LOSS_STOP_BPS, errors::BAD_GUARDS);
            assert(guards.min_leader_stake_bps.into() <= BPS_DENOMINATOR, errors::BAD_GUARDS);
            assert(guards.payout_tolerance_bps <= MAX_PAYOUT_TOLERANCE_BPS, errors::BAD_GUARDS);
            assert(
                guards.escape_delay != 0 && guards.escape_delay <= MAX_ESCAPE_DELAY,
                errors::BAD_GUARDS,
            );
            assert(guards.escape_unshield_window <= MAX_ESCAPE_UNSHIELD_WINDOW, errors::BAD_GUARDS);
            self.guards.write(guards);
        }

        fn _set_timelock_delay(ref self: ContractState, delay: u64) {
            assert(
                delay >= MIN_TIMELOCK_DELAY && delay <= MAX_TIMELOCK_DELAY, errors::BAD_TIMELOCK,
            );
            self.timelock_delay.write(delay);
        }
    }
}
