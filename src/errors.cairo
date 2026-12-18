//! Revert reasons. Each fits in a short string (31 characters).

pub const ZERO_ADDRESS: felt252 = 'Vault: zero address';
pub const ZERO_AMOUNT: felt252 = 'Vault: zero amount';
pub const ZERO_SHARES: felt252 = 'Vault: zero shares';
pub const ZERO_NAV: felt252 = 'Vault: zero NAV';
pub const SLIPPAGE_EXCEEDED: felt252 = 'Vault: slippage exceeded';
pub const NOT_LEADER: felt252 = 'Vault: caller is not leader';
pub const NOT_GUARDIAN: felt252 = 'Vault: caller is not guardian';
pub const TOKEN_NOT_ALLOWED: felt252 = 'Vault: token not allowed';
pub const TOKEN_ALREADY_ALLOWED: felt252 = 'Vault: token already allowed';
pub const TOO_MANY_TOKENS: felt252 = 'Vault: too many tokens';
pub const FEE_TOO_HIGH: felt252 = 'Vault: fee too high';
pub const BAD_GUARDS: felt252 = 'Vault: guard out of range';
pub const BAD_NAME: felt252 = 'Factory: bad name or symbol';
pub const SALT_USED: felt252 = 'Factory: salt already used';
pub const NO_ROUTERS: felt252 = 'Vault: no routers';
pub const SAME_SIGNERS: felt252 = 'Vault: leader is guardian';
pub const ZERO_KEY: felt252 = 'Vault: zero pool key hash';

// Deposits, withdrawals and escape.
pub const STALE_NAV: felt252 = 'Vault: NAV is stale';
pub const VAULT_CAP: felt252 = 'Vault: vault cap exceeded';
pub const DEPOSITOR_CAP: felt252 = 'Vault: depositor cap exceeded';
pub const ESCAPE_MODE: felt252 = 'Vault: escape mode';
pub const NOT_ESCAPE_MODE: felt252 = 'Vault: not in escape mode';
pub const ESCAPE_NOT_OPEN: felt252 = 'Vault: in-kind not open yet';
pub const ESCAPE_TOO_EARLY: felt252 = 'Vault: escape delay not over';
pub const BAD_REQUEST: felt252 = 'Vault: unknown request';
pub const NOT_PENDING: felt252 = 'Vault: request not pending';
pub const NOT_REQUEST_OWNER: felt252 = 'Vault: not request owner';
pub const CANNOT_PAY: felt252 = 'Vault: caller cannot pay';
pub const NOT_OWNER: felt252 = 'Factory: caller is not owner';
pub const NAV_TOO_OLD: felt252 = 'Vault: need NAV after request';
pub const UNDERPAID: felt252 = 'Vault: payout below owed';
pub const OVERPAID: felt252 = 'Vault: payout above owed';
pub const LEADER_STAKE_LOCKED: felt252 = 'Vault: leader stake locked';

// NAV.
pub const EPOCH_TOO_SOON: felt252 = 'Vault: epoch too soon';
pub const NO_SNAPSHOT: felt252 = 'Vault: no snapshot';
pub const WRONG_EPOCH: felt252 = 'Vault: wrong epoch';
pub const ALREADY_PROVEN: felt252 = 'Vault: epoch already proven';
pub const WRONG_PROOF_BLOCK: felt252 = 'Vault: proof not at snapshot';
pub const INVALID_PROOF: felt252 = 'Vault: NAV proof not verified';

// What the vault will sign for in the pool. See `private_vault.cairo`, "Signature policy".
pub const BAD_SIGNATURE: felt252 = 'Policy: bad signature';
pub const SIGNATURE_EXPIRED: felt252 = 'Policy: approval expired';
pub const NOT_POOL_CALL: felt252 = 'Policy: not one pool call';
pub const NOT_THIS_VAULT: felt252 = 'Policy: user is not vault';
pub const WRONG_KEY: felt252 = 'Policy: wrong pool key';
pub const BAD_CALLDATA: felt252 = 'Policy: bad calldata';
pub const NOT_TO_VAULT: felt252 = 'Policy: recipient not vault';
pub const NOT_ALLOWED_SOLO: felt252 = 'Policy: needs both signers';
pub const NO_EXTERNAL: felt252 = 'Policy: invoke not allowed';
pub const NO_SHIELD_IN_ESCAPE: felt252 = 'Policy: no deposit in escape';
pub const ONE_TRADE: felt252 = 'Policy: one trade at a time';
pub const BAD_TRADE: felt252 = 'Policy: trade incomplete';
pub const NOT_ANONYMIZER: felt252 = 'Policy: not the anonymizer';
pub const BAD_SHADOW: felt252 = 'Policy: shadow not fresh';
pub const BAD_OPEN_NOTE: felt252 = 'Policy: bad open note';
pub const BAD_GUARD_CALLS: felt252 = 'Policy: trade guard missing';
pub const BAD_ROUTE: felt252 = 'Policy: call not to router';
pub const TRADING_NOT_ALLOWED: felt252 = 'Policy: trading not allowed';
pub const TRADE_TOO_BIG: felt252 = 'Policy: trade too big';
pub const MIN_OUT_TOO_LOW: felt252 = 'Policy: min out too low';
