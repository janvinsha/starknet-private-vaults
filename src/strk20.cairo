//! Types, hashes and views of STRK20, Starknet's privacy pool, and its shadow account anonymizer.
//!
//! Everything here mirrors StarkWare's `privacy` and `shadow_account_anonymizer` packages
//! (github.com/starkware-libs/starknet-privacy), so the vault talks to the live contracts
//! directly:
//!
//! - `actions`: the client actions a vault signs, with the pool's field and variant order.
//! - `objects`: the structs the pool stores per note.
//! - `hashes`: the pool's note id, nullifier, channel and amount encryption hashes.
//! - `pool`: the subset of the pool's read-only `IViews` interface the NAV reporter uses.
//! - `proof_facts`: the facts a virtual Starknet OS proof attaches to a transaction, which is how
//!   the pool, and the vault's NAV checkpoints, accept client-side proofs.
//! - `shadow`: the anonymizer's open-note types and shadow account lookup.

pub mod actions;
pub mod hashes;
pub mod objects;
pub mod pool;
pub mod proof_facts;
pub mod shadow;
