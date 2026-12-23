use starknet::ContractAddress;

/// The salt that marks an open note, whose amount is stored in plain text.
pub const OPEN_NOTE_SALT: u128 = 1;

/// An instruction to credit an open note, returned by an anonymizer's `privacy_invoke`.
///
/// Field order and types match `privacy::objects::OpenNoteDeposit`, so the Serde encoding is
/// identical and the pool decodes our anonymizer's return value directly.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct OpenNoteDeposit {
    /// The identifier of the open note to deposit to.
    pub note_id: felt252,
    /// The ERC-20 token to deposit.
    pub token: ContractAddress,
    /// The amount of tokens to deposit.
    pub amount: u128,
}

/// A note as the pool stores it, matching `privacy::objects::Note`.
///
/// `packed_value` is `salt * 2^128 + amount`. For an open note the salt is `OPEN_NOTE_SALT` and
/// the amount is plain (zero until deposited to). For an encrypted note the salt is at least 2,
/// the amount is encrypted, and `token` is zero.
#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct Note {
    pub packed_value: felt252,
    pub token: ContractAddress,
}
