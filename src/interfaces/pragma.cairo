//! The subset of Pragma's oracle interface that the price adapter calls.
//!
//! Types and the entry point match Pragma's `IPragmaABI` on Starknet.

/// What kind of feed to read. The vault only uses spot entries, keyed by pair id such as
/// `'ETH/USD'`.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub enum DataType {
    SpotEntry: felt252,
    FutureEntry: (felt252, u64),
    GenericEntry: felt252,
}

/// A median price and its metadata.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct PragmaPricesResponse {
    pub price: u128,
    pub decimals: u32,
    pub last_updated_timestamp: u64,
    pub num_sources_aggregated: u32,
    pub expiration_timestamp: Option<u64>,
}

#[starknet::interface]
pub trait IPragmaABI<TState> {
    fn get_data_median(self: @TState, data_type: DataType) -> PragmaPricesResponse;
}
