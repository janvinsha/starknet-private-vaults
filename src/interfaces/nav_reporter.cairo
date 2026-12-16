use starknet::ContractAddress;
use crate::nav_hash::TokenSnapshot;

/// One note the vault account owns in the pool, as the account's keys open it.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct NoteOpening {
    /// The address that opened the channel the note came through.
    pub sender: ContractAddress,
    /// The channel's key, from the sender to the vault account.
    pub channel_key: felt252,
    /// Index into the snapshot's tokens.
    pub token_index: u32,
    /// The note's index within its channel and token.
    pub index: u32,
}

/// Private inputs to a NAV report. They only ever exist inside a client-side proof.
#[derive(Drop, Debug, Serde)]
pub struct NavReportInput {
    pub vault: ContractAddress,
    /// The vault account's pool private key, which makes its nullifiers.
    pub owner_private_key: felt252,
    /// The snapshot's tokens: prices and public balances, checked against the snapshot hash.
    pub tokens: Span<TokenSnapshot>,
    /// Every note counted, in strictly increasing note id order.
    pub notes: Span<NoteOpening>,
    pub holdings_salt: felt252,
}

/// Proves a vault's NAV from the live pool's storage.
///
/// The guardian never sends `report_nav` as a normal transaction: it runs it with the virtual
/// Starknet OS against the block of the vault's latest snapshot, proves that run, and attaches the
/// proof to its `submit_nav` transaction. The private key and note openings stay in the proof.
#[starknet::interface]
pub trait INavReporter<TState> {
    /// The STRK20 pool the reporter reads.
    fn pool(self: @TState) -> ContractAddress;
    /// The message `report_nav` would send, without sending it.
    fn compute_nav(self: @TState, input: NavReportInput) -> Array<felt252>;
    /// Computes the NAV message and sends it to L1, where the proof's facts pick it up.
    fn report_nav(ref self: TState, input: NavReportInput) -> Array<felt252>;
}
