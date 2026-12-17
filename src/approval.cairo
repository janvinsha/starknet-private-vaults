//! What the leader and the guardian sign to let the vault act in the STRK20 pool.
//!
//! The pool asks the vault to validate every transaction that names it as the user (see
//! `is_custom_signature_valid` in `private_vault.cairo`). The vault accepts a signature over a
//! SNIP-12 (revision 1) typed message, so a leader can approve from any Starknet wallet and the
//! wallet shows what is being signed:
//!
//! ```text
//! domain:  { name: 'Veilfund', version: '1', chainId, revision: '1' }
//! message: VeilfundApproval { vault: ContractAddress, actions: felt, expires: u128 }
//! ```
//!
//! `actions` is the Poseidon hash of the pool actions exactly as they appear in the call's
//! calldata, after `user_addr` and the pool key. The key is never part of what is signed, so the
//! leader's wallet never needs it; the vault checks the key separately against its stored hash.

use core::hash::{HashStateExTrait, HashStateTrait};
use core::poseidon::{PoseidonTrait, poseidon_hash_span};
use starknet::ContractAddress;

/// `starknet_keccak` of the SNIP-12 revision 1 `StarknetDomain` type.
pub const STARKNET_DOMAIN_TYPE_HASH: felt252 =
    0x1ff2f602e42168014d405a94f75e8a93d640751d71d16311266e140d8b0a210;

/// `starknet_keccak('"VeilfundApproval"("vault":"ContractAddress","actions":"felt","expires":"u128")')`
pub const APPROVAL_TYPE_HASH: felt252 = selector!(
    "\"VeilfundApproval\"(\"vault\":\"ContractAddress\",\"actions\":\"felt\",\"expires\":\"u128\")",
);

pub const DOMAIN_NAME: felt252 = 'Veilfund';
pub const DOMAIN_VERSION: felt252 = 1;
pub const DOMAIN_REVISION: felt252 = 1;

/// Hash of the pool actions the vault is asked to approve.
pub fn actions_hash(actions_calldata: Span<felt252>) -> felt252 {
    poseidon_hash_span(actions_calldata)
}

pub fn domain_hash(chain_id: felt252) -> felt252 {
    PoseidonTrait::new()
        .update_with(STARKNET_DOMAIN_TYPE_HASH)
        .update_with(DOMAIN_NAME)
        .update_with(DOMAIN_VERSION)
        .update_with(chain_id)
        .update_with(DOMAIN_REVISION)
        .finalize()
}

pub fn approval_struct_hash(vault: ContractAddress, actions: felt252, expires: u64) -> felt252 {
    PoseidonTrait::new()
        .update_with(APPROVAL_TYPE_HASH)
        .update_with(vault)
        .update_with(actions)
        .update_with(expires)
        .finalize()
}

/// The SNIP-12 message hash `signer` signs: `poseidon('StarkNet Message', domain, signer,
/// struct)`.
pub fn approval_hash(
    chain_id: felt252,
    signer: ContractAddress,
    vault: ContractAddress,
    actions: felt252,
    expires: u64,
) -> felt252 {
    PoseidonTrait::new()
        .update_with('StarkNet Message')
        .update_with(domain_hash(chain_id))
        .update_with(signer)
        .update_with(approval_struct_hash(vault, actions, expires))
        .finalize()
}
