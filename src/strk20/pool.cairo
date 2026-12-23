use starknet::ContractAddress;
use crate::strk20::objects::Note;

/// The read-only part of the STRK20 pool the vault uses.
///
/// Each function has the same name and signature as in `privacy::interface::IViews`, so a
/// dispatcher built from this trait calls the live pool with the right selectors and decodes its
/// answers. The pool keeps notes and nullifiers in plain storage maps, not Merkle trees, so these
/// views, read inside a virtual OS proof against a given block, are how a holder proves what it
/// owns at that block.
#[starknet::interface]
pub trait IPrivacyPoolViews<TState> {
    /// Whether the channel with this marker exists.
    fn channel_exists(self: @TState, channel_marker: felt252) -> bool;
    /// The note stored under `note_id`, or a zero note.
    fn get_note(self: @TState, note_id: felt252) -> Note;
    /// Whether this nullifier has been written, which means its note is spent.
    fn nullifier_exists(self: @TState, nullifier: felt252) -> bool;
    /// The public key a user registered with `SetViewingKey`, or zero.
    fn get_public_key(self: @TState, user_addr: ContractAddress) -> felt252;
}
