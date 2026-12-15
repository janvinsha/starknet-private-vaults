//! A copy-trading vault: depositors pool a base asset, the leader trades it across an
//! allow-list of tokens, and share holders redeem a pro-rata slice of every holding.

#[starknet::contract]
pub mod CopyTradingVault {
    use core::cmp::max;
    use core::num::traits::Zero;
    use openzeppelin_access::ownable::OwnableComponent;
    use openzeppelin_interfaces::erc20::{
        IERC20Dispatcher, IERC20DispatcherTrait, IERC20Metadata, IERC20MetadataDispatcher,
        IERC20MetadataDispatcherTrait,
    };
    use openzeppelin_security::pausable::PausableComponent;
    use openzeppelin_security::reentrancyguard::ReentrancyGuardComponent;
    use openzeppelin_token::erc20::{
        ERC20Component, ERC20HooksEmptyImpl, SafeERC20DispatcherImpl, SafeERC20DispatcherTrait,
    };
    use starknet::storage::{
        Map, MutableVecTrait, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess, Vec, VecTrait,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use crate::constants::{
        BPS_DENOMINATOR, DECIMALS_OFFSET, MAX_ENTRY_FEE_BPS, MAX_EXIT_FEE_BPS,
        MAX_MANAGEMENT_FEE_BPS, MAX_SLIPPAGE_BPS, MAX_TRACKED_TOKENS,
    };
    use crate::interfaces::price_oracle::{IPriceOracleDispatcher, IPriceOracleDispatcherTrait};
    use crate::interfaces::swap_adapter::{ISwapAdapterDispatcher, ISwapAdapterDispatcherTrait};
    use crate::interfaces::vault::{ICopyTradingVault, IVaultAdmin, IVaultTrading};
    use crate::types::{FeeConfig, TokenAmount};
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
        treasury: ContractAddress,
        swap_adapter: ContractAddress,
        price_oracle: ContractAddress,
        fee_config: FeeConfig,
        max_slippage_bps: u16,
        last_fee_accrual: u64,
        tracked_tokens: Vec<ContractAddress>,
        is_tracked: Map<ContractAddress, bool>,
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
        Redeem: Redeem,
        TradeExecuted: TradeExecuted,
        ManagementFeeAccrued: ManagementFeeAccrued,
        LeaderUpdated: LeaderUpdated,
        TreasuryUpdated: TreasuryUpdated,
        SwapAdapterUpdated: SwapAdapterUpdated,
        PriceOracleUpdated: PriceOracleUpdated,
        FeeConfigUpdated: FeeConfigUpdated,
        MaxSlippageUpdated: MaxSlippageUpdated,
        TokenAdded: TokenAdded,
        TokenRemoved: TokenRemoved,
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
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct Redeem {
        #[key]
        pub owner: ContractAddress,
        #[key]
        pub receiver: ContractAddress,
        pub shares: u256,
        pub exit_fee_shares: u256,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct TradeExecuted {
        #[key]
        pub leader: ContractAddress,
        pub token_in: ContractAddress,
        pub token_out: ContractAddress,
        pub amount_in: u256,
        pub amount_out: u256,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct ManagementFeeAccrued {
        pub shares: u256,
        pub elapsed: u64,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct LeaderUpdated {
        pub leader: ContractAddress,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct TreasuryUpdated {
        pub treasury: ContractAddress,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct SwapAdapterUpdated {
        pub swap_adapter: ContractAddress,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct PriceOracleUpdated {
        pub price_oracle: ContractAddress,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct FeeConfigUpdated {
        pub fee_config: FeeConfig,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct MaxSlippageUpdated {
        pub max_slippage_bps: u16,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct TokenAdded {
        pub token: ContractAddress,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct TokenRemoved {
        pub token: ContractAddress,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        name: ByteArray,
        symbol: ByteArray,
        asset: ContractAddress,
        owner: ContractAddress,
        leader: ContractAddress,
        treasury: ContractAddress,
        swap_adapter: ContractAddress,
        price_oracle: ContractAddress,
        fee_config: FeeConfig,
        max_slippage_bps: u16,
    ) {
        assert(asset.is_non_zero(), errors::ZERO_ADDRESS);
        self.ownable.initializer(owner);
        self.erc20.initializer(name, symbol);

        let asset_decimals = IERC20MetadataDispatcher { contract_address: asset }.decimals();
        self.share_decimals.write(asset_decimals + DECIMALS_OFFSET);
        self.asset.write(asset);
        self._add_token(asset);

        self._set_leader(leader);
        self._set_treasury(treasury);
        self._set_swap_adapter(swap_adapter);
        self._set_price_oracle(price_oracle);
        self._set_fee_config(fee_config);
        self._set_max_slippage_bps(max_slippage_bps);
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
    impl CopyTradingVaultImpl of ICopyTradingVault<ContractState> {
        fn deposit(
            ref self: ContractState, assets: u256, receiver: ContractAddress, min_shares: u256,
        ) -> u256 {
            self.pausable.assert_not_paused();
            self.reentrancy_guard.start();
            assert(assets.is_non_zero(), errors::ZERO_AMOUNT);
            assert(receiver.is_non_zero(), errors::ZERO_ADDRESS);

            self._accrue_management_fee();
            let (shares, entry_fee) = self._quote_deposit(assets, self._total_supply());
            assert(shares.is_non_zero(), errors::ZERO_SHARES);
            assert(shares >= min_shares, errors::SLIPPAGE_EXCEEDED);

            let sender = get_caller_address();
            let asset = IERC20Dispatcher { contract_address: self.asset.read() };
            asset.assert_transfer_from(sender, get_contract_address(), assets - entry_fee);
            if entry_fee.is_non_zero() {
                asset.assert_transfer_from(sender, self.treasury.read(), entry_fee);
            }
            self.erc20.mint(receiver, shares);

            self.emit(Deposit { sender, receiver, assets, entry_fee, shares });
            self.reentrancy_guard.end();
            shares
        }

        // Intentionally not pausable: holders can always exit, in kind.
        fn redeem(
            ref self: ContractState, shares: u256, receiver: ContractAddress,
        ) -> Array<TokenAmount> {
            self.reentrancy_guard.start();
            assert(shares.is_non_zero(), errors::ZERO_AMOUNT);
            assert(receiver.is_non_zero(), errors::ZERO_ADDRESS);

            self._accrue_management_fee();
            let owner = get_caller_address();
            let total_supply = self._total_supply();
            let exit_fee_shares = math::bps_of_up(shares, self.fee_config.read().exit_fee_bps);
            let net_shares = shares - exit_fee_shares;
            assert(net_shares.is_non_zero(), errors::ZERO_SHARES);

            let payouts = self._pro_rata_amounts(net_shares, total_supply);
            if exit_fee_shares.is_non_zero() {
                self.erc20._transfer(owner, self.treasury.read(), exit_fee_shares);
            }
            self.erc20.burn(owner, net_shares);
            for payout in payouts.span() {
                if (*payout.amount).is_non_zero() {
                    IERC20Dispatcher { contract_address: *payout.token }
                        .assert_transfer(receiver, *payout.amount);
                }
            }

            self.emit(Redeem { owner, receiver, shares, exit_fee_shares });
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

        fn treasury(self: @ContractState) -> ContractAddress {
            self.treasury.read()
        }

        fn swap_adapter(self: @ContractState) -> ContractAddress {
            self.swap_adapter.read()
        }

        fn price_oracle(self: @ContractState) -> ContractAddress {
            self.price_oracle.read()
        }

        fn fee_config(self: @ContractState) -> FeeConfig {
            self.fee_config.read()
        }

        fn max_slippage_bps(self: @ContractState) -> u16 {
            self.max_slippage_bps.read()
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

        fn total_assets(self: @ContractState) -> u256 {
            self._total_assets()
        }

        fn pending_management_fee_shares(self: @ContractState) -> u256 {
            self._pending_management_fee_shares()
        }

        fn preview_deposit(self: @ContractState, assets: u256) -> u256 {
            let total_supply = self._total_supply() + self._pending_management_fee_shares();
            let (shares, _) = self._quote_deposit(assets, total_supply);
            shares
        }

        fn preview_redeem(self: @ContractState, shares: u256) -> Array<TokenAmount> {
            let total_supply = self._total_supply() + self._pending_management_fee_shares();
            let exit_fee_shares = math::bps_of_up(shares, self.fee_config.read().exit_fee_bps);
            self._pro_rata_amounts(shares - exit_fee_shares, total_supply)
        }
    }

    #[abi(embed_v0)]
    impl VaultTradingImpl of IVaultTrading<ContractState> {
        fn execute_swap(
            ref self: ContractState,
            token_in: ContractAddress,
            token_out: ContractAddress,
            amount_in: u256,
            min_amount_out: u256,
            route: Span<felt252>,
        ) -> u256 {
            self.pausable.assert_not_paused();
            self.reentrancy_guard.start();
            let leader = get_caller_address();
            assert(leader == self.leader.read(), errors::NOT_LEADER);
            assert(token_in != token_out, errors::SAME_TOKEN);
            assert(
                self.is_tracked.read(token_in) && self.is_tracked.read(token_out),
                errors::TOKEN_NOT_ALLOWED,
            );
            assert(amount_in.is_non_zero(), errors::ZERO_AMOUNT);

            // Never accept less than the oracle price minus the allowed slippage, so a careless
            // or compromised leader cannot sell vault funds at a bad price.
            let fair_amount_out = self._quote(token_in, amount_in, token_out);
            let max_slippage_bps: u256 = self.max_slippage_bps.read().into();
            let oracle_floor = math::mul_div_up(
                fair_amount_out, BPS_DENOMINATOR - max_slippage_bps, BPS_DENOMINATOR,
            );
            let min_out = max(min_amount_out, oracle_floor);

            let vault = get_contract_address();
            let adapter = self.swap_adapter.read();
            let token_in_dispatcher = IERC20Dispatcher { contract_address: token_in };
            let token_out_dispatcher = IERC20Dispatcher { contract_address: token_out };
            let balance_before = token_out_dispatcher.balance_of(vault);

            assert(token_in_dispatcher.approve(adapter, amount_in), errors::APPROVE_FAILED);
            ISwapAdapterDispatcher { contract_address: adapter }
                .swap(token_in, token_out, amount_in, min_out, vault, route);
            assert(token_in_dispatcher.approve(adapter, 0), errors::APPROVE_FAILED);

            let amount_out = token_out_dispatcher.balance_of(vault) - balance_before;
            assert(amount_out >= min_out, errors::INSUFFICIENT_OUTPUT);

            self.emit(TradeExecuted { leader, token_in, token_out, amount_in, amount_out });
            self.reentrancy_guard.end();
            amount_out
        }
    }

    #[abi(embed_v0)]
    impl VaultAdminImpl of IVaultAdmin<ContractState> {
        fn set_leader(ref self: ContractState, leader: ContractAddress) {
            self.ownable.assert_only_owner();
            self._set_leader(leader);
        }

        fn set_treasury(ref self: ContractState, treasury: ContractAddress) {
            self.ownable.assert_only_owner();
            self._accrue_management_fee();
            self._set_treasury(treasury);
        }

        fn set_swap_adapter(ref self: ContractState, swap_adapter: ContractAddress) {
            self.ownable.assert_only_owner();
            self._set_swap_adapter(swap_adapter);
        }

        fn set_price_oracle(ref self: ContractState, price_oracle: ContractAddress) {
            self.ownable.assert_only_owner();
            self._set_price_oracle(price_oracle);
        }

        fn set_fee_config(ref self: ContractState, fee_config: FeeConfig) {
            self.ownable.assert_only_owner();
            // Charge the time elapsed so far at the old rate.
            self._accrue_management_fee();
            self._set_fee_config(fee_config);
        }

        fn set_max_slippage_bps(ref self: ContractState, max_slippage_bps: u16) {
            self.ownable.assert_only_owner();
            self._set_max_slippage_bps(max_slippage_bps);
        }

        fn add_token(ref self: ContractState, token: ContractAddress) {
            self.ownable.assert_only_owner();
            self._add_token(token);
        }

        fn remove_token(ref self: ContractState, token: ContractAddress) {
            self.ownable.assert_only_owner();
            assert(token != self.asset.read(), errors::CANNOT_REMOVE_ASSET);
            assert(self.is_tracked.read(token), errors::TOKEN_NOT_ALLOWED);
            // A token with a balance still backs shares, so it must stay in NAV and payouts.
            let balance = IERC20Dispatcher { contract_address: token }
                .balance_of(get_contract_address());
            assert(balance.is_zero(), errors::TOKEN_HAS_BALANCE);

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
            self.emit(TokenRemoved { token });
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

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn _total_supply(self: @ContractState) -> u256 {
            self.erc20.ERC20_total_supply.read()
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

        fn _total_assets(self: @ContractState) -> u256 {
            let asset = self.asset.read();
            let vault = get_contract_address();
            let mut total = 0;
            for i in 0..self.tracked_tokens.len() {
                let token = self.tracked_tokens.at(i).read();
                let balance = IERC20Dispatcher { contract_address: token }.balance_of(vault);
                total += self._quote(token, balance, asset);
            }
            total
        }

        /// Returns `(shares, entry_fee)` for a deposit of `assets` against `total_supply`.
        fn _quote_deposit(self: @ContractState, assets: u256, total_supply: u256) -> (u256, u256) {
            let entry_fee = math::bps_of_up(assets, self.fee_config.read().entry_fee_bps);
            let total_assets = self._total_assets();
            assert(total_supply.is_zero() || total_assets.is_non_zero(), errors::ZERO_NAV);
            let shares = math::assets_to_shares(assets - entry_fee, total_assets, total_supply);
            (shares, entry_fee)
        }

        /// Each tracked token's share of the vault for `shares` out of `total_supply`.
        fn _pro_rata_amounts(
            self: @ContractState, shares: u256, total_supply: u256,
        ) -> Array<TokenAmount> {
            let vault = get_contract_address();
            let mut amounts = array![];
            for i in 0..self.tracked_tokens.len() {
                let token = self.tracked_tokens.at(i).read();
                let amount = if total_supply.is_zero() {
                    0
                } else {
                    let balance = IERC20Dispatcher { contract_address: token }.balance_of(vault);
                    math::mul_div_down(balance, shares, total_supply)
                };
                amounts.append(TokenAmount { token, amount });
            }
            amounts
        }

        fn _pending_management_fee_shares(self: @ContractState) -> u256 {
            let now = get_block_timestamp();
            let last = self.last_fee_accrual.read();
            if now <= last {
                return 0;
            }
            math::management_fee_shares(
                self._total_supply(), self.fee_config.read().management_fee_bps, now - last,
            )
        }

        fn _accrue_management_fee(ref self: ContractState) -> u256 {
            let now = get_block_timestamp();
            let last = self.last_fee_accrual.read();
            if now <= last {
                return 0;
            }
            let shares = self._pending_management_fee_shares();
            self.last_fee_accrual.write(now);
            if shares.is_non_zero() {
                self.erc20.mint(self.treasury.read(), shares);
                self.emit(ManagementFeeAccrued { shares, elapsed: now - last });
            }
            shares
        }

        fn _add_token(ref self: ContractState, token: ContractAddress) {
            assert(token.is_non_zero(), errors::ZERO_ADDRESS);
            assert(!self.is_tracked.read(token), errors::TOKEN_ALREADY_ALLOWED);
            assert(self.tracked_tokens.len() < MAX_TRACKED_TOKENS, errors::TOO_MANY_TOKENS);
            self.tracked_tokens.push(token);
            self.is_tracked.write(token, true);
            self.emit(TokenAdded { token });
        }

        fn _set_leader(ref self: ContractState, leader: ContractAddress) {
            assert(leader.is_non_zero(), errors::ZERO_ADDRESS);
            self.leader.write(leader);
            self.emit(LeaderUpdated { leader });
        }

        fn _set_treasury(ref self: ContractState, treasury: ContractAddress) {
            assert(treasury.is_non_zero(), errors::ZERO_ADDRESS);
            self.treasury.write(treasury);
            self.emit(TreasuryUpdated { treasury });
        }

        fn _set_swap_adapter(ref self: ContractState, swap_adapter: ContractAddress) {
            assert(swap_adapter.is_non_zero(), errors::ZERO_ADDRESS);
            self.swap_adapter.write(swap_adapter);
            self.emit(SwapAdapterUpdated { swap_adapter });
        }

        fn _set_price_oracle(ref self: ContractState, price_oracle: ContractAddress) {
            assert(price_oracle.is_non_zero(), errors::ZERO_ADDRESS);
            self.price_oracle.write(price_oracle);
            self.emit(PriceOracleUpdated { price_oracle });
        }

        fn _set_fee_config(ref self: ContractState, fee_config: FeeConfig) {
            assert(fee_config.entry_fee_bps <= MAX_ENTRY_FEE_BPS, errors::FEE_TOO_HIGH);
            assert(fee_config.exit_fee_bps <= MAX_EXIT_FEE_BPS, errors::FEE_TOO_HIGH);
            assert(fee_config.management_fee_bps <= MAX_MANAGEMENT_FEE_BPS, errors::FEE_TOO_HIGH);
            self.fee_config.write(fee_config);
            self.emit(FeeConfigUpdated { fee_config });
        }

        fn _set_max_slippage_bps(ref self: ContractState, max_slippage_bps: u16) {
            assert(max_slippage_bps <= MAX_SLIPPAGE_BPS, errors::SLIPPAGE_TOO_HIGH);
            self.max_slippage_bps.write(max_slippage_bps);
            self.emit(MaxSlippageUpdated { max_slippage_bps });
        }
    }
}
