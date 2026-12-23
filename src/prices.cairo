//! Prices from Pragma, Starknet's oracle, shared by the vault and the trade guard.
//!
//! Every quote reads Pragma's USD median for both tokens and checks that each price is recent
//! and came from enough sources, so a stale or thin feed stops trades, snapshots and payouts
//! rather than mispricing them.

use core::num::traits::Zero;
use starknet::{ContractAddress, get_block_timestamp};
use crate::interfaces::pragma::{DataType, IPragmaABIDispatcher, IPragmaABIDispatcherTrait};
use crate::math;

pub mod Errors {
    pub const NO_FEED: felt252 = 'Prices: no feed for token';
    pub const BAD_PRICE: felt252 = 'Prices: zero price';
    pub const STALE_PRICE: felt252 = 'Prices: stale price';
    pub const FEW_SOURCES: felt252 = 'Prices: too few sources';
    pub const BAD_CONFIG: felt252 = 'Prices: bad oracle config';
}

/// Where prices come from and how fresh they must be.
#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct OracleConfig {
    pub pragma: ContractAddress,
    /// Prices older than this many seconds are refused.
    pub max_staleness: u64,
    /// Prices aggregated from fewer sources are refused.
    pub min_sources: u32,
}

/// How one token is priced: its Pragma pair against USD, such as 'ETH/USD', and its decimals.
#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct Feed {
    pub pair_id: felt252,
    pub token_decimals: u8,
}

/// A token and its Pragma pair, as vaults and the factory are configured.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct TokenFeed {
    pub token: ContractAddress,
    pub pair_id: felt252,
}

pub fn assert_valid_config(config: OracleConfig) {
    assert(
        config.pragma.is_non_zero() && config.max_staleness != 0 && config.min_sources != 0,
        Errors::BAD_CONFIG,
    );
}

/// USD price of one whole token, and the decimals to divide a base-unit amount by: the token's
/// decimals plus Pragma's price decimals.
pub fn usd_price(config: OracleConfig, feed: Feed) -> (u256, u8) {
    assert(feed.pair_id != 0, Errors::NO_FEED);
    let response = IPragmaABIDispatcher { contract_address: config.pragma }
        .get_data_median(DataType::SpotEntry(feed.pair_id));
    assert(response.price != 0, Errors::BAD_PRICE);
    assert(
        get_block_timestamp() <= response.last_updated_timestamp + config.max_staleness,
        Errors::STALE_PRICE,
    );
    assert(response.num_sources_aggregated >= config.min_sources, Errors::FEW_SOURCES);
    let price_decimals: u8 = response.decimals.try_into().expect(Errors::BAD_PRICE);
    (response.price.into(), feed.token_decimals + price_decimals)
}

/// Value of `amount` of the token behind `feed_in`, in base units of the token behind `feed_out`.
pub fn quote(config: OracleConfig, feed_in: Feed, amount: u256, feed_out: Feed) -> u256 {
    if amount.is_zero() {
        return 0;
    }
    if feed_in == feed_out {
        return amount;
    }
    let (price_in, decimals_in) = usd_price(config, feed_in);
    let (price_out, decimals_out) = usd_price(config, feed_out);
    math::mul_div_down(
        amount, price_in * math::pow10(decimals_out), price_out * math::pow10(decimals_in),
    )
}

/// `amount` less `bps` basis points, rounded down: the least a trade may return.
pub fn less_bps(amount: u256, bps: u16) -> u256 {
    math::mul_div_down(amount, crate::constants::BPS_DENOMINATOR - bps.into(), 10_000)
}
