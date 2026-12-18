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

/// Fixed-point unit for share prices.
pub const WAD: u256 = 1_000_000_000_000_000_000;

/// A NAV can be at most this old before deposits stop: seven days.
pub const MAX_NAV_AGE: u64 = 604_800;

/// The loss stop can be set no looser than 50% below the high-water mark.
pub const MAX_LOSS_STOP_BPS: u16 = 5_000;

/// Withdrawals may be overpaid by at most 1% to absorb rounding.
pub const MAX_PAYOUT_TOLERANCE_BPS: u16 = 100;

/// The escape hatch can never take longer than fourteen days to open.
pub const MAX_ESCAPE_DELAY: u64 = 1_209_600;

/// In-kind redemption opens at most seven days after escape starts.
pub const MAX_ESCAPE_UNSHIELD_WINDOW: u64 = 604_800;

/// No single trade may sell more than the whole NAV.
pub const MAX_TRADE_BPS: u16 = 10_000;

/// SRC5's own interface id.
pub const SRC5_ID: felt252 = 0x3f918d17e5ee77373b56385708f855659a07f75997f365cf87748628532a055;

/// SRC5 id the STRK20 pool checks before asking an account to validate a signature itself:
/// `selector!("is_custom_signature_valid")`.
pub const ICUSTOM_SIGNATURE_VALIDATION_ID: felt252 =
    0x2eb9faa4ce06e09879e93803798b87d22877b73964334356bf9e0d8cc22ded;

/// A new guardian takes over this long after the factory owner schedules it: two days.
pub const GUARDIAN_CHANGE_DELAY: u64 = 172_800;
