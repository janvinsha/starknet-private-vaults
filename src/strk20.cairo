//! Types and seams for STRK20, Starknet's privacy pool.
//!
//! `objects` mirrors the public types the pool exchanges with anonymizer contracts. `pool` is
//! the small slice of pool behaviour the vault relies on. StarkWare has not published the pool's
//! full contract interface, so `pool` is our own seam: a production deployment wires it to an
//! adapter over the real pool once that interface is public.

pub mod objects;
pub mod pool;
