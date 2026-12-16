//! Types, hashes and views of STRK20, Starknet's privacy pool.
//!
//! Everything here mirrors StarkWare's `privacy` package (github.com/starkware-libs/
//! starknet-privacy, `packages/privacy`), so that the vault talks to the live pool directly:
//!
//! - `objects`: the structs the pool exchanges with anonymizers and stores per note, with the
//!   same field order, so Serde and storage encodings match.
//! - `hashes`: the pool's note id, nullifier, channel marker and amount encryption hashes.
//! - `pool`: the subset of the pool's read-only `IViews` interface the vault uses.
//! - `proof_facts`: the facts a virtual Starknet OS proof attaches to a transaction, which is how
//!   the pool, and now the vault's NAV checkpoints, accept client-side proofs.

pub mod hashes;
pub mod objects;
pub mod pool;
pub mod proof_facts;
