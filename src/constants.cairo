//! Protocol-wide constants.

/// Denominator for every value expressed in basis points.
pub const BPS_DENOMINATOR: u256 = 10_000;

/// Length of a year used for management fee accrual (365 days).
pub const SECONDS_PER_YEAR: u256 = 31_536_000;

/// Upper bound on the entry fee: 5%.
pub const MAX_ENTRY_FEE_BPS: u16 = 500;

/// Upper bound on the exit fee: 5%.
pub const MAX_EXIT_FEE_BPS: u16 = 500;

/// Upper bound on the yearly management fee: 5%.
pub const MAX_MANAGEMENT_FEE_BPS: u16 = 500;

/// Upper bound on how far a trade may execute below the oracle price: 10%.
pub const MAX_SLIPPAGE_BPS: u16 = 1_000;

/// Maximum number of tokens a vault can hold, the base asset included.
/// Keeps NAV and redemption loops bounded.
pub const MAX_TRACKED_TOKENS: u64 = 8;

/// Shares carry this many more decimals than the base asset.
pub const DECIMALS_OFFSET: u8 = 3;

/// `10 ** DECIMALS_OFFSET`. Virtual shares that make donation (inflation) attacks unprofitable.
pub const VIRTUAL_SHARES: u256 = 1_000;
