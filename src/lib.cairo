//! Copy-trading vaults for Starknet.
//!
//! Depositors pool a base asset into a vault, a designated leader trades the pool across a
//! small allow-list of tokens, and every share holder owns a pro-rata slice of the result.

pub mod constants;
pub mod errors;
pub mod interfaces;
pub mod math;
pub mod mocks;
pub mod types;
pub mod vault;
