use starknet::ContractAddress;

#[starknet::interface]
pub trait IMockPriceOracle<TState> {
    /// Sets the USD value of one base unit of `token`, scaled by 1e30.
    fn set_price(ref self: TState, token: ContractAddress, price: u256);
}

/// A price oracle with prices set by hand.
#[starknet::contract]
pub mod MockPriceOracle {
    use starknet::ContractAddress;
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use crate::interfaces::price_oracle::IPriceOracle;
    use crate::math;

    #[storage]
    struct Storage {
        prices: Map<ContractAddress, u256>,
    }

    #[abi(embed_v0)]
    impl PriceOracleImpl of IPriceOracle<ContractState> {
        fn quote(
            self: @ContractState,
            token: ContractAddress,
            amount: u256,
            quote_token: ContractAddress,
        ) -> u256 {
            let token_price = self.prices.read(token);
            let quote_price = self.prices.read(quote_token);
            assert(token_price != 0 && quote_price != 0, 'Oracle: missing price');
            math::mul_div_down(amount, token_price, quote_price)
        }
    }

    #[abi(embed_v0)]
    impl MockPriceOracleImpl of super::IMockPriceOracle<ContractState> {
        fn set_price(ref self: ContractState, token: ContractAddress, price: u256) {
            self.prices.write(token, price);
        }
    }
}
