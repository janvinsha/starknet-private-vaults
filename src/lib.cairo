//! Veilfund: private copy-trading vaults on Starknet's STRK20 privacy pool.
//!
//! Four contracts. `private_vault` is a vault: it is the pool user itself, so its holdings are
//! notes nobody else can open, and it approves only pool transactions that keep its money in its
//! own notes, its own balance or fair-priced trades. `factory` lets anyone create one and lists
//! them. `nav_reporter` proves a vault's NAV from the pool's storage, and `trade_guard` checks
//! each trade's price at execution.

pub mod approval;
pub mod constants;
pub mod demo_nav_verifier;
pub mod errors;
pub mod factory;
pub mod interfaces;
pub mod math;
pub mod mocks;
pub mod nav_hash;
pub mod nav_reporter;
pub mod prices;
pub mod private_vault;
pub mod strk20;
pub mod trade_guard;
pub mod types;
