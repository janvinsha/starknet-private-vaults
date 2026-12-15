/// The part of the privacy pool's state that the vault checks onchain.
///
/// The NAV proof shows that the vault's notes are in the pool's note tree and absent from its
/// nullifier set at a given root. The vault accepts the proof only if that root is one the pool
/// actually had. Whether the live pool exposes historical roots this way is an open question
/// for StarkWare (see docs/ARCHITECTURE.md), so this is a seam with a mock behind it.
#[starknet::interface]
pub trait IPrivacyPoolRoots<TState> {
    /// Whether `root` is a current or recent root of the pool's note and nullifier trees.
    fn is_known_root(self: @TState, root: felt252) -> bool;
}
