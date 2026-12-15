//! Revert reasons raised by the vault.

pub const ZERO_ADDRESS: felt252 = 'Vault: zero address';
pub const ZERO_AMOUNT: felt252 = 'Vault: zero amount';
pub const ZERO_SHARES: felt252 = 'Vault: zero shares';
pub const ZERO_NAV: felt252 = 'Vault: zero NAV';
pub const SLIPPAGE_EXCEEDED: felt252 = 'Vault: slippage exceeded';
pub const NOT_LEADER: felt252 = 'Vault: caller is not leader';
pub const SAME_TOKEN: felt252 = 'Vault: same token';
pub const TOKEN_NOT_ALLOWED: felt252 = 'Vault: token not allowed';
pub const TOKEN_ALREADY_ALLOWED: felt252 = 'Vault: token already allowed';
pub const TOO_MANY_TOKENS: felt252 = 'Vault: too many tokens';
pub const CANNOT_REMOVE_ASSET: felt252 = 'Vault: cannot remove asset';
pub const TOKEN_HAS_BALANCE: felt252 = 'Vault: token has balance';
pub const FEE_TOO_HIGH: felt252 = 'Vault: fee too high';
pub const SLIPPAGE_TOO_HIGH: felt252 = 'Vault: slippage bps too high';
pub const INSUFFICIENT_OUTPUT: felt252 = 'Vault: insufficient output';
pub const APPROVE_FAILED: felt252 = 'Vault: approve failed';
