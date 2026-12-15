//! Types shared by the vault interfaces and implementations.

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

/// A NAV claimed for the latest snapshot, backed by a proof in the fact registry.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct NavReport {
    pub epoch: u64,
    /// Root of the pool's note and nullifier trees the proof was made against.
    pub pool_root: felt252,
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
    pub pool_root: felt252,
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

/// A configuration change that must wait out the timelock.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub enum ConfigChange {
    SetLeader: ContractAddress,
    SetGuardian: ContractAddress,
    SetTreasury: ContractAddress,
    SetPriceOracle: ContractAddress,
    SetVaultAccount: ContractAddress,
    SetPoolRoots: ContractAddress,
    /// Fact registry and the hash of the NAV program it must have verified.
    SetNavVerifier: (ContractAddress, felt252),
    /// Hash of the vault account's nullifier key, which the NAV program outputs.
    SetNullifierKeyHash: felt252,
    SetFeeConfig: FeeConfig,
    SetGuards: Guards,
    SetTimelockDelay: u64,
    AddToken: ContractAddress,
    RemoveToken: ContractAddress,
    /// Lets trading resume after the loss stop and resets the high-water mark to the
    /// latest share price.
    ClearLossStop,
}
