//! The pool's client actions, copied from `privacy::actions`.
//!
//! A vault signs one kind of transaction: a single call to the pool's `compile_actions` with the
//! vault as `user_addr`. The vault's signature policy (see `private_vault.cairo`) decodes the
//! actions with these types, so field order and variant order must match the pool exactly, or
//! Serde would read a different action than the pool executes. `test_strk20_vectors` pins them.

use starknet::ContractAddress;

pub const IDENTITY_KEY_TAG: felt252 = 'IDENTITY_KEY_TAG:V1';

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct SetViewingKeyInput {
    pub random: felt252,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct OpenChannelInput {
    pub recipient_addr: ContractAddress,
    pub index: usize,
    pub random: felt252,
    pub salt: felt252,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct OpenSubchannelInput {
    pub recipient_addr: ContractAddress,
    pub recipient_public_key: felt252,
    pub channel_key: felt252,
    pub index: usize,
    pub token: ContractAddress,
    pub salt: felt252,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct CreateEncNoteInput {
    pub recipient_addr: ContractAddress,
    pub recipient_public_key: felt252,
    pub token: ContractAddress,
    pub amount: u128,
    pub index: usize,
    pub salt: u128,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct CreateOpenNoteInput {
    pub recipient_addr: ContractAddress,
    pub recipient_public_key: felt252,
    pub token: ContractAddress,
    pub index: usize,
    pub random: felt252,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct DepositInput {
    pub token: ContractAddress,
    pub amount: u128,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct UseNoteInput {
    pub channel_key: felt252,
    pub token: ContractAddress,
    pub index: usize,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct WithdrawInput {
    pub to_addr: ContractAddress,
    pub token: ContractAddress,
    pub amount: u128,
    pub random: felt252,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct InvokeExternalInput {
    pub contract_address: ContractAddress,
    pub calldata: Span<felt252>,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct ComputeAndInvokeInput {
    pub contract_address: ContractAddress,
    pub compute_additional_data: Span<felt252>,
    pub invoke_additional_data: Span<felt252>,
}

#[derive(Serde, Copy, Drop, Debug, PartialEq)]
pub enum ClientAction {
    SetViewingKey: SetViewingKeyInput,
    OpenChannel: OpenChannelInput,
    OpenSubchannel: OpenSubchannelInput,
    CreateEncNote: CreateEncNoteInput,
    CreateOpenNote: CreateOpenNoteInput,
    Deposit: DepositInput,
    UseNote: UseNoteInput,
    Withdraw: WithdrawInput,
    InvokeExternal: InvokeExternalInput,
    ComputeAndInvoke: ComputeAndInvokeInput,
}

/// `h(IDENTITY_KEY_TAG, user_addr, user_private_key, contract_address)`: the pool's identity key
/// for a `ComputeAndInvoke` target, matching `privacy::hashes::compute_identity_key`.
pub fn identity_key(
    user_addr: ContractAddress, user_private_key: felt252, contract_address: ContractAddress,
) -> felt252 {
    core::poseidon::poseidon_hash_span(
        array![IDENTITY_KEY_TAG, user_addr.into(), user_private_key, contract_address.into()]
            .span(),
    )
}
