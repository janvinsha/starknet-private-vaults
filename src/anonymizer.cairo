//! Our own swap anonymizer for the STRK20 privacy pool.
//!
//! The pool calls `privacy_invoke` in the middle of a private transaction: it has already sent
//! the input tokens here, and afterwards it pulls the approved output into a fresh open note.
//! The contract checks the pool is the caller, that both tokens are on its allow-list, that the
//! trade is under the size cap and that the fill clears an oracle price floor, so a leaked or
//! misused key cannot dump vault notes at a bad price through it.

#[starknet::contract]
pub mod PrivateSwapAnonymizer {
    use core::num::traits::Zero;
    use openzeppelin_access::ownable::OwnableComponent;
    use openzeppelin_interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
    use openzeppelin_security::pausable::PausableComponent;
    use openzeppelin_security::reentrancyguard::ReentrancyGuardComponent;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_caller_address, get_contract_address};
    use crate::constants::{BPS_DENOMINATOR, MAX_SLIPPAGE_BPS};
    use crate::interfaces::anonymizer::{
        AnonymizerLimits, IPrivateSwapAnonymizer, IPrivateSwapAnonymizerAdmin,
    };
    use crate::interfaces::price_oracle::{IPriceOracleDispatcher, IPriceOracleDispatcherTrait};
    use crate::interfaces::swap_adapter::{ISwapAdapterDispatcher, ISwapAdapterDispatcherTrait};
    use crate::strk20::objects::OpenNoteDeposit;
    use crate::{errors, math};

    component!(path: OwnableComponent, storage: ownable, event: OwnableEvent);
    component!(path: PausableComponent, storage: pausable, event: PausableEvent);
    component!(
        path: ReentrancyGuardComponent, storage: reentrancy_guard, event: ReentrancyGuardEvent,
    );

    #[abi(embed_v0)]
    impl OwnableTwoStepMixinImpl =
        OwnableComponent::OwnableTwoStepMixinImpl<ContractState>;
    impl OwnableInternalImpl = OwnableComponent::InternalImpl<ContractState>;
    #[abi(embed_v0)]
    impl PausableImpl = PausableComponent::PausableImpl<ContractState>;
    impl PausableInternalImpl = PausableComponent::InternalImpl<ContractState>;
    impl ReentrancyGuardInternalImpl = ReentrancyGuardComponent::InternalImpl<ContractState>;

    pub mod Errors {
        pub const NOT_POOL: felt252 = 'Anon: caller is not the pool';
        pub const TRADE_TOO_LARGE: felt252 = 'Anon: trade above size cap';
        pub const BELOW_FLOOR: felt252 = 'Anon: output below price floor';
        pub const NO_INPUT: felt252 = 'Anon: input not received';
    }

    #[storage]
    struct Storage {
        #[substorage(v0)]
        ownable: OwnableComponent::Storage,
        #[substorage(v0)]
        pausable: PausableComponent::Storage,
        #[substorage(v0)]
        reentrancy_guard: ReentrancyGuardComponent::Storage,
        pool: ContractAddress,
        swap_adapter: ContractAddress,
        price_oracle: ContractAddress,
        quote_token: ContractAddress,
        limits: AnonymizerLimits,
        allowed: Map<ContractAddress, bool>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        #[flat]
        OwnableEvent: OwnableComponent::Event,
        #[flat]
        PausableEvent: PausableComponent::Event,
        #[flat]
        ReentrancyGuardEvent: ReentrancyGuardComponent::Event,
        PrivateSwap: PrivateSwap,
        TokenAllowed: TokenAllowed,
        LimitsSet: LimitsSet,
    }

    /// Emitted per trade. Holds no trader, vault or note owner: only the pool calls in.
    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct PrivateSwap {
        pub token_in: ContractAddress,
        pub amount_in: u256,
        pub token_out: ContractAddress,
        pub amount_out: u256,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct TokenAllowed {
        #[key]
        pub token: ContractAddress,
        pub allowed: bool,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct LimitsSet {
        pub limits: AnonymizerLimits,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        pool: ContractAddress,
        swap_adapter: ContractAddress,
        price_oracle: ContractAddress,
        quote_token: ContractAddress,
        limits: AnonymizerLimits,
        allowed_tokens: Span<ContractAddress>,
    ) {
        assert(pool.is_non_zero(), errors::ZERO_ADDRESS);
        assert(quote_token.is_non_zero(), errors::ZERO_ADDRESS);
        self.ownable.initializer(owner);
        self.pool.write(pool);
        self.quote_token.write(quote_token);
        self._set_swap_adapter(swap_adapter);
        self._set_price_oracle(price_oracle);
        self._set_limits(limits);
        for token in allowed_tokens {
            self._set_token_allowed(*token, true);
        }
    }

    #[abi(embed_v0)]
    impl AnonymizerImpl of IPrivateSwapAnonymizer<ContractState> {
        fn privacy_invoke(
            ref self: ContractState,
            token_in: ContractAddress,
            amount_in: u128,
            token_out: ContractAddress,
            min_amount_out: u128,
            note_id: felt252,
            route: Span<felt252>,
        ) -> Span<OpenNoteDeposit> {
            self.reentrancy_guard.start();
            self.pausable.assert_not_paused();
            let pool = self.pool.read();
            assert(get_caller_address() == pool, Errors::NOT_POOL);
            assert(token_in != token_out, errors::SAME_TOKEN);
            assert(self.allowed.read(token_in), errors::TOKEN_NOT_ALLOWED);
            assert(self.allowed.read(token_out), errors::TOKEN_NOT_ALLOWED);
            assert(amount_in != 0, errors::ZERO_AMOUNT);

            let this = get_contract_address();
            let input = IERC20Dispatcher { contract_address: token_in };
            let output = IERC20Dispatcher { contract_address: token_out };
            let amount_in_u256: u256 = amount_in.into();
            assert(input.balance_of(this) >= amount_in_u256, Errors::NO_INPUT);

            let floor = self._min_output(token_in, amount_in_u256, token_out, min_amount_out);

            // Measure what actually arrived rather than trusting the venue's return value.
            let before = output.balance_of(this);
            let adapter = self.swap_adapter.read();
            assert(input.approve(adapter, amount_in_u256), errors::APPROVE_FAILED);
            ISwapAdapterDispatcher { contract_address: adapter }
                .swap(token_in, token_out, amount_in_u256, floor, this, route);
            assert(input.approve(adapter, 0), errors::APPROVE_FAILED);
            let received = output.balance_of(this) - before;
            assert(received >= floor, Errors::BELOW_FLOOR);

            // The pool pulls the output with transfer_from; it cannot exceed u128 by design.
            let amount_out: u128 = received.try_into().expect(errors::INSUFFICIENT_OUTPUT);
            assert(output.approve(pool, received), errors::APPROVE_FAILED);

            self
                .emit(
                    PrivateSwap {
                        token_in, amount_in: amount_in_u256, token_out, amount_out: received,
                    },
                );
            self.reentrancy_guard.end();
            array![OpenNoteDeposit { note_id, token: token_out, amount: amount_out }].span()
        }

        fn min_output(
            self: @ContractState,
            token_in: ContractAddress,
            amount_in: u128,
            token_out: ContractAddress,
            min_amount_out: u128,
        ) -> u256 {
            self._min_output(token_in, amount_in.into(), token_out, min_amount_out)
        }

        fn pool(self: @ContractState) -> ContractAddress {
            self.pool.read()
        }

        fn swap_adapter(self: @ContractState) -> ContractAddress {
            self.swap_adapter.read()
        }

        fn price_oracle(self: @ContractState) -> ContractAddress {
            self.price_oracle.read()
        }

        fn quote_token(self: @ContractState) -> ContractAddress {
            self.quote_token.read()
        }

        fn limits(self: @ContractState) -> AnonymizerLimits {
            self.limits.read()
        }

        fn is_token_allowed(self: @ContractState, token: ContractAddress) -> bool {
            self.allowed.read(token)
        }
    }

    #[abi(embed_v0)]
    impl AnonymizerAdminImpl of IPrivateSwapAnonymizerAdmin<ContractState> {
        fn set_swap_adapter(ref self: ContractState, swap_adapter: ContractAddress) {
            self.ownable.assert_only_owner();
            self._set_swap_adapter(swap_adapter);
        }

        fn set_price_oracle(ref self: ContractState, price_oracle: ContractAddress) {
            self.ownable.assert_only_owner();
            self._set_price_oracle(price_oracle);
        }

        fn set_limits(ref self: ContractState, limits: AnonymizerLimits) {
            self.ownable.assert_only_owner();
            self._set_limits(limits);
        }

        fn set_token_allowed(ref self: ContractState, token: ContractAddress, allowed: bool) {
            self.ownable.assert_only_owner();
            self._set_token_allowed(token, allowed);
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
        fn _min_output(
            self: @ContractState,
            token_in: ContractAddress,
            amount_in: u256,
            token_out: ContractAddress,
            min_amount_out: u128,
        ) -> u256 {
            let oracle = IPriceOracleDispatcher { contract_address: self.price_oracle.read() };
            let limits = self.limits.read();
            if limits.max_trade_value.is_non_zero() {
                let quote_token = self.quote_token.read();
                let value = if token_in == quote_token {
                    amount_in
                } else {
                    oracle.quote(token_in, amount_in, quote_token)
                };
                assert(value <= limits.max_trade_value, Errors::TRADE_TOO_LARGE);
            }
            let fair_out = oracle.quote(token_in, amount_in, token_out);
            let slippage: u256 = limits.max_slippage_bps.into();
            let oracle_floor = math::mul_div_up(
                fair_out, BPS_DENOMINATOR - slippage, BPS_DENOMINATOR,
            );
            let requested: u256 = min_amount_out.into();
            if requested > oracle_floor {
                requested
            } else {
                oracle_floor
            }
        }

        fn _set_swap_adapter(ref self: ContractState, swap_adapter: ContractAddress) {
            assert(swap_adapter.is_non_zero(), errors::ZERO_ADDRESS);
            self.swap_adapter.write(swap_adapter);
        }

        fn _set_price_oracle(ref self: ContractState, price_oracle: ContractAddress) {
            assert(price_oracle.is_non_zero(), errors::ZERO_ADDRESS);
            self.price_oracle.write(price_oracle);
        }

        fn _set_limits(ref self: ContractState, limits: AnonymizerLimits) {
            assert(limits.max_slippage_bps <= MAX_SLIPPAGE_BPS, errors::SLIPPAGE_TOO_HIGH);
            self.limits.write(limits);
            self.emit(LimitsSet { limits });
        }

        fn _set_token_allowed(ref self: ContractState, token: ContractAddress, allowed: bool) {
            assert(token.is_non_zero(), errors::ZERO_ADDRESS);
            self.allowed.write(token, allowed);
            self.emit(TokenAllowed { token, allowed });
        }
    }
}
