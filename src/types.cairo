//! Types shared by the vault interfaces and implementations.

use core::num::traits::Zero;
use starknet::ContractAddress;
use crate::constants::{
    BPS_DENOMINATOR, MAX_ENTRY_FEE_BPS, MAX_ESCAPE_DELAY, MAX_ESCAPE_UNSHIELD_WINDOW,
    MAX_EXIT_FEE_BPS, MAX_LOSS_STOP_BPS, MAX_MANAGEMENT_FEE_BPS, MAX_NAV_AGE,
    MAX_PAYOUT_TOLERANCE_BPS, MAX_SLIPPAGE_BPS, MAX_TRADE_BPS,
};
use crate::errors;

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

/// Safety limits of a private vault.
#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct Guards {
    /// Deposits and withdrawal payouts need a NAV snapshot younger than this, in seconds.
    pub max_nav_age: u64,
    /// Minimum time between snapshots, in seconds.
    pub min_epoch_interval: u64,
    /// Trading halts when NAV per share falls this far below its high-water mark.
    pub loss_stop_bps: u16,
    /// The leader's locked shares must be at least this share of the supply to trade.
    pub min_leader_stake_bps: u16,
    /// A withdrawal may be overpaid by at most this much, to absorb rounding across tokens.
    pub payout_tolerance_bps: u16,
    /// Cap on NAV plus deposits since the last checkpoint, in base asset. Zero means no cap.
    pub vault_deposit_cap: u256,
    /// Cap on what one receiver may have deposited, net of withdrawals. Zero means no cap.
    pub depositor_cap: u256,
    /// How long a withdrawal request may wait before anyone can trigger the escape hatch.
    pub escape_delay: u64,
    /// After escape starts, in-kind redemption opens when the guardian confirms the unshield
    /// or after this long, whichever is first.
    pub escape_unshield_window: u64,
    /// One trade may sell at most this share of the latest NAV, in basis points.
    pub max_trade_bps: u16,
    /// A trade's minimum output may be at most this far below the oracle price, in basis points.
    pub max_slippage_bps: u16,
}

/// What the NAV program must commit to for one epoch. Recorded onchain by `snapshot`.
#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct NavSnapshot {
    pub epoch: u64,
    pub timestamp: u64,
    pub block_number: u64,
    pub total_supply: u256,
    /// Poseidon hash of every tracked token's price and public balances. See `nav_hash`.
    pub tokens_hash: felt252,
    /// Poseidon hash of the whole snapshot, which the program outputs.
    pub snapshot_hash: felt252,
}

/// A NAV claimed for the latest snapshot. The transaction that submits it carries a virtual
/// Starknet OS proof of the NAV reporter's run against the snapshot's block.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct NavReport {
    pub epoch: u64,
    /// Total value of the vault in base asset: notes plus public balances.
    pub nav: u256,
    /// Salted hash of the private holdings, which depositors and auditors can open.
    pub holdings_commitment: felt252,
}

/// An accepted NAV.
#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct Checkpoint {
    pub epoch: u64,
    /// When the snapshot behind this NAV was taken.
    pub timestamp: u64,
    pub nav: u256,
    pub total_supply: u256,
    /// Base asset per share, scaled by 1e18, with the same virtual offsets as share pricing.
    pub share_price_wad: u256,
    pub holdings_commitment: felt252,
    /// The block whose pool state the NAV proof read.
    pub proof_block: u64,
}

/// Running performance statistics, updated on every accepted NAV.
#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct TrackRecord {
    pub checkpoints: u64,
    pub first_share_price_wad: u256,
    pub latest_share_price_wad: u256,
    pub high_water_mark_wad: u256,
    /// Current distance below the high-water mark, in basis points.
    pub drawdown_bps: u16,
    /// Largest drawdown ever recorded, in basis points.
    pub max_drawdown_bps: u16,
}

#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub enum WithdrawalStatus {
    #[default]
    None,
    Pending,
    Fulfilled,
    Cancelled,
}

#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct WithdrawalRequest {
    pub owner: ContractAddress,
    pub receiver: ContractAddress,
    pub shares: u256,
    pub requested_at: u64,
    pub status: WithdrawalStatus,
}

/// Fee limits, checked by the factory before it deploys and by the vault when it is created.
pub fn assert_valid_fees(fee_config: FeeConfig) {
    assert(fee_config.entry_fee_bps <= MAX_ENTRY_FEE_BPS, errors::FEE_TOO_HIGH);
    assert(fee_config.exit_fee_bps <= MAX_EXIT_FEE_BPS, errors::FEE_TOO_HIGH);
    assert(fee_config.management_fee_bps <= MAX_MANAGEMENT_FEE_BPS, errors::FEE_TOO_HIGH);
}

/// Guard limits, checked by the factory before it deploys and by the vault when it is created.
pub fn assert_valid_guards(guards: Guards) {
    assert(guards.max_nav_age != 0 && guards.max_nav_age <= MAX_NAV_AGE, errors::BAD_GUARDS);
    assert(guards.min_epoch_interval <= guards.max_nav_age, errors::BAD_GUARDS);
    assert(guards.loss_stop_bps <= MAX_LOSS_STOP_BPS, errors::BAD_GUARDS);
    assert(guards.min_leader_stake_bps.into() <= BPS_DENOMINATOR, errors::BAD_GUARDS);
    assert(guards.payout_tolerance_bps <= MAX_PAYOUT_TOLERANCE_BPS, errors::BAD_GUARDS);
    assert(guards.escape_delay != 0 && guards.escape_delay <= MAX_ESCAPE_DELAY, errors::BAD_GUARDS);
    assert(guards.escape_unshield_window <= MAX_ESCAPE_UNSHIELD_WINDOW, errors::BAD_GUARDS);
    assert(guards.max_trade_bps <= MAX_TRADE_BPS, errors::BAD_GUARDS);
    assert(
        guards.max_slippage_bps != 0 && guards.max_slippage_bps <= MAX_SLIPPAGE_BPS,
        errors::BAD_GUARDS,
    );
}

/// Two different parties, or the joint signature means nothing; and a pool key to hold notes.
pub fn assert_valid_signers(
    leader: ContractAddress, guardian: ContractAddress, nullifier_key_hash: felt252,
) {
    assert(leader.is_non_zero() && guardian.is_non_zero(), errors::ZERO_ADDRESS);
    assert(leader != guardian, errors::SAME_SIGNERS);
    assert(nullifier_key_hash != 0, errors::ZERO_KEY);
}
