//! The part of StarkWare's shadow account anonymizer the vault uses, copied from
//! `shadow_account_anonymizer` in github.com/starkware-libs/starknet-privacy.
//!
//! A vault trades through a fresh shadow account: the pool withdraws the sold token to the
//! shadow's address, the anonymizer runs the trade as that shadow, and the bought token is
//! collected back into an open note owned by the vault. On chain the trade looks like any other
//! shadow account's, so it cannot be tied to the vault.

use core::hash::HashStateTrait;
use core::poseidon::PoseidonTrait;
use starknet::ContractAddress;

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct ShadowAccountInfo {
    pub nonce: u64,
    pub address: ContractAddress,
    pub is_deployed: bool,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub enum CollectPolicy {
    All,
    Diff,
    Exact: u128,
}

#[derive(Serde, Copy, Drop, PartialEq, Debug)]
pub struct OpenNote {
    pub note_id: felt252,
    pub token: ContractAddress,
    pub collect_policy: CollectPolicy,
}

/// `hash(identity_key, dapp_name)`, as the anonymizer computes it.
pub fn partial_commitment(identity_key: felt252, dapp_name: felt252) -> felt252 {
    PoseidonTrait::new().update(identity_key).update(dapp_name).finalize()
}

/// `hash(partial_commitment, nonce)`: the commitment a shadow account is deployed under.
pub fn commitment_from_partial(partial_commitment: felt252, nonce: felt252) -> felt252 {
    PoseidonTrait::new().update(partial_commitment).update(nonce).finalize()
}

#[starknet::interface]
pub trait IShadowAccountAnonymizer<T> {
    fn get_shadow_accounts(
        self: @T,
        partial_commitment: felt252,
        start_nonce: u64,
        end_nonce: u64,
        until_undeployed: bool,
    ) -> Span<ShadowAccountInfo>;
}
