//! Fixed-point helpers. Every rounding direction favours the vault over the caller.

use openzeppelin_utils::math::{Rounding, u256_mul_div};
use crate::constants::{BPS_DENOMINATOR, SECONDS_PER_YEAR, VIRTUAL_SHARES};

/// `x * y / denominator`, rounded down.
pub fn mul_div_down(x: u256, y: u256, denominator: u256) -> u256 {
    u256_mul_div(x, y, denominator, Rounding::Floor)
}

/// `x * y / denominator`, rounded up.
pub fn mul_div_up(x: u256, y: u256, denominator: u256) -> u256 {
    u256_mul_div(x, y, denominator, Rounding::Ceil)
}

/// `bps` basis points of `amount`, rounded up. Used for fees.
pub fn bps_of_up(amount: u256, bps: u16) -> u256 {
    mul_div_up(amount, bps.into(), BPS_DENOMINATOR)
}

/// Shares minted for `assets` of value, given the vault's NAV and share supply, rounded down.
///
/// The virtual share and asset offsets make the first-depositor donation attack unprofitable,
/// following the OpenZeppelin ERC-4626 approach.
pub fn assets_to_shares(assets: u256, total_assets: u256, total_supply: u256) -> u256 {
    mul_div_down(assets, total_supply + VIRTUAL_SHARES, total_assets + 1)
}

/// Shares to mint to the treasury for `elapsed` seconds of management fee.
///
/// Uses the linear form `supply * fee * elapsed / year`, so holders are diluted by slightly
/// less than the nominal yearly rate. Accrual runs on every deposit and redemption, which keeps
/// the difference negligible.
pub fn management_fee_shares(total_supply: u256, fee_bps: u16, elapsed: u64) -> u256 {
    if total_supply == 0 || fee_bps == 0 || elapsed == 0 {
        return 0;
    }
    let fee_bps: u256 = fee_bps.into();
    let elapsed: u256 = elapsed.into();
    mul_div_down(total_supply, fee_bps * elapsed, BPS_DENOMINATOR * SECONDS_PER_YEAR)
}
