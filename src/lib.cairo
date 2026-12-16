//! Copy-trading vaults for Starknet.
//!
//! Depositors pool a base asset into a vault, a designated leader trades the pool across a
//! small allow-list of tokens, and every share holder owns a pro-rata slice of the result.
//!
//! `vault` is the original public vault. `private_vault`, `vault_account` and `anonymizer`
//! are the private version, whose holdings live as notes in the live STRK20 privacy pool, and
//! `nav_reporter` proves what those notes are worth.

pub mod anonymizer;
pub mod constants;
pub mod errors;
pub mod interfaces;
pub mod math;
pub mod mocks;
pub mod nav_hash;
pub mod nav_reporter;
pub mod oracles;
pub mod private_vault;
pub mod strk20;
pub mod types;
pub mod vault;
pub mod vault_account;
pub mod vault_factory;
