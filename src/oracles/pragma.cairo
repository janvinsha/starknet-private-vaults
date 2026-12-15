use starknet::ContractAddress;

/// How a token is priced on Pragma.
#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct PragmaFeed {
    /// Pragma pair id against USD, such as 'ETH/USD'.
    pub pair_id: felt252,
    /// The token's own decimals.
    pub token_decimals: u8,
}

#[starknet::interface]
pub trait IPragmaOracleAdapterAdmin<TState> {
    fn set_feed(ref self: TState, token: ContractAddress, feed: PragmaFeed);
    fn remove_feed(ref self: TState, token: ContractAddress);
    fn set_limits(ref self: TState, max_staleness: u64, min_sources: u32);
    fn feed(self: @TState, token: ContractAddress) -> PragmaFeed;
    fn limits(self: @TState) -> (u64, u32);
}

/// Values tokens against each other through Pragma's USD median prices.
///
/// Every quote checks that both prices are recent and came from enough sources, so a stale or
/// thin feed stops trades and snapshots rather than mispricing them.
#[starknet::contract]
pub mod PragmaOracleAdapter {
    use core::num::traits::Zero;
    use openzeppelin_access::ownable::OwnableComponent;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp};
    use crate::interfaces::pragma::{DataType, IPragmaABIDispatcher, IPragmaABIDispatcherTrait};
    use crate::interfaces::price_oracle::IPriceOracle;
    use crate::{errors, math};
    use super::PragmaFeed;

    component!(path: OwnableComponent, storage: ownable, event: OwnableEvent);

    #[abi(embed_v0)]
    impl OwnableTwoStepMixinImpl =
        OwnableComponent::OwnableTwoStepMixinImpl<ContractState>;
    impl OwnableInternalImpl = OwnableComponent::InternalImpl<ContractState>;

    pub mod Errors {
        pub const NO_FEED: felt252 = 'Pragma: no feed for token';
        pub const BAD_PRICE: felt252 = 'Pragma: zero price';
        pub const STALE_PRICE: felt252 = 'Pragma: stale price';
        pub const FEW_SOURCES: felt252 = 'Pragma: too few sources';
    }

    #[storage]
    struct Storage {
        #[substorage(v0)]
        ownable: OwnableComponent::Storage,
        pragma: ContractAddress,
        feeds: Map<ContractAddress, PragmaFeed>,
        max_staleness: u64,
        min_sources: u32,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        #[flat]
        OwnableEvent: OwnableComponent::Event,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        pragma: ContractAddress,
        max_staleness: u64,
        min_sources: u32,
    ) {
        assert(pragma.is_non_zero(), errors::ZERO_ADDRESS);
        self.ownable.initializer(owner);
        self.pragma.write(pragma);
        self.max_staleness.write(max_staleness);
        self.min_sources.write(min_sources);
    }

    #[abi(embed_v0)]
    impl PriceOracleImpl of IPriceOracle<ContractState> {
        fn quote(
            self: @ContractState,
            token: ContractAddress,
            amount: u256,
            quote_token: ContractAddress,
        ) -> u256 {
            if token == quote_token || amount.is_zero() {
                return amount;
            }
            let (price_in, decimals_in) = self._usd_price(token);
            let (price_out, decimals_out) = self._usd_price(quote_token);
            // amount * price_in / 10^decimals_in USD, converted into quote_token base units.
            math::mul_div_down(
                amount, price_in * math::pow10(decimals_out), price_out * math::pow10(decimals_in),
            )
        }
    }

    #[abi(embed_v0)]
    impl AdminImpl of super::IPragmaOracleAdapterAdmin<ContractState> {
        fn set_feed(ref self: ContractState, token: ContractAddress, feed: PragmaFeed) {
            self.ownable.assert_only_owner();
            assert(token.is_non_zero(), errors::ZERO_ADDRESS);
            assert(feed.pair_id != 0, Errors::NO_FEED);
            self.feeds.write(token, feed);
        }

        fn remove_feed(ref self: ContractState, token: ContractAddress) {
            self.ownable.assert_only_owner();
            self.feeds.write(token, PragmaFeed { pair_id: 0, token_decimals: 0 });
        }

        fn set_limits(ref self: ContractState, max_staleness: u64, min_sources: u32) {
            self.ownable.assert_only_owner();
            self.max_staleness.write(max_staleness);
            self.min_sources.write(min_sources);
        }

        fn feed(self: @ContractState, token: ContractAddress) -> PragmaFeed {
            self.feeds.read(token)
        }

        fn limits(self: @ContractState) -> (u64, u32) {
            (self.max_staleness.read(), self.min_sources.read())
        }
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        /// USD price of one whole token and the combined decimals to divide a base-unit
        /// amount by: token decimals plus Pragma's price decimals.
        fn _usd_price(self: @ContractState, token: ContractAddress) -> (u256, u8) {
            let feed = self.feeds.read(token);
            assert(feed.pair_id != 0, Errors::NO_FEED);
            let response = IPragmaABIDispatcher { contract_address: self.pragma.read() }
                .get_data_median(DataType::SpotEntry(feed.pair_id));
            assert(response.price != 0, Errors::BAD_PRICE);
            let now = get_block_timestamp();
            assert(
                now <= response.last_updated_timestamp + self.max_staleness.read(),
                Errors::STALE_PRICE,
            );
            assert(response.num_sources_aggregated >= self.min_sources.read(), Errors::FEW_SOURCES);
            let price_decimals: u8 = response.decimals.try_into().unwrap();
            (response.price.into(), feed.token_decimals + price_decimals)
        }
    }
}
