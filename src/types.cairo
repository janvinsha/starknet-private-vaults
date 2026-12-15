//! Types shared by the vault interfaces and implementation.

use starknet::ContractAddress;

/// Fee settings, each in basis points.
#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct FeeConfig {
    /// Taken from every deposit, in the base asset.
    pub entry_fee_bps: u16,
    /// Taken from every redemption, in vault shares.
    pub exit_fee_bps: u16,
    /// Charged per year on the whole vault by minting shares to the treasury.
    pub management_fee_bps: u16,
}

/// An amount of a given token.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct TokenAmount {
    pub token: ContractAddress,
    pub amount: u256,
}
