/// The SRC-6 signature check every Starknet account exposes. The vault asks its leader's and
/// guardian's accounts to check their approvals, so any wallet that signs SNIP-12 messages works.
#[starknet::interface]
pub trait IAccount<TState> {
    fn is_valid_signature(self: @TState, hash: felt252, signature: Array<felt252>) -> felt252;
}
