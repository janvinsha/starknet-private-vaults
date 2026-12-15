use starknet::ContractAddress;

/// An instruction to credit an open note, returned by an anonymizer's `privacy_invoke`.
///
/// Field order and types match `privacy::objects::OpenNoteDeposit` in StarkWare's
/// starknet-privacy repository, so the Serde encoding is identical and the pool can decode the
/// return value of our anonymizer directly.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct OpenNoteDeposit {
    /// The identifier of the open note to deposit to.
    pub note_id: felt252,
    /// The ERC-20 token to deposit.
    pub token: ContractAddress,
    /// The amount of tokens to deposit.
    pub amount: u128,
}
