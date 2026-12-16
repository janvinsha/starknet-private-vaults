//! Client-side proofs, the way STRK20 accepts them.
//!
//! A user proves a transaction's execution against a recent block with the virtual Starknet OS,
//! off chain and with private inputs. The proof travels with a normal transaction, the sequencer
//! verifies it, and the facts it proved show up in `tx_info.proof_facts`. A contract trusts a
//! claim by finding the hash of the matching L2-to-L1 message among those facts. This mirrors
//! `privacy::utils::{ProofFacts, compute_message_hash}` and the pool's `validate_proof`.

use core::poseidon::poseidon_hash_span;
use starknet::syscalls::get_execution_info_v3_syscall;
use starknet::{ContractAddress, SyscallResultTrait};

pub const VIRTUAL_SNOS: felt252 = 'VIRTUAL_SNOS';
pub const VIRTUAL_SNOS0: felt252 = 'VIRTUAL_SNOS0';

pub mod Errors {
    pub const NO_PROOF_FACTS: felt252 = 'Proof: no proof facts';
    pub const BAD_PROOF_FACTS: felt252 = 'Proof: bad proof facts';
    pub const BAD_VARIANT: felt252 = 'Proof: not a virtual OS proof';
    pub const BAD_OUTPUT_VERSION: felt252 = 'Proof: bad OS output version';
}

/// Field order matches `privacy::utils::ProofFacts`.
#[derive(Drop, Serde, Debug, Copy, PartialEq)]
pub struct ProofFacts {
    pub proof_version: felt252,
    pub program_variant: felt252,
    pub virtual_program_hash: felt252,
    pub starknet_os_output_version: felt252,
    pub base_block_number: u64,
    pub base_block_hash: felt252,
    pub starknet_os_config_hash: felt252,
    pub message_to_l1_hashes: Span<felt252>,
}

/// The current transaction's proof facts, checked to come from the virtual Starknet OS.
pub fn read_proof_facts() -> ProofFacts {
    let info = get_execution_info_v3_syscall().unwrap_syscall();
    let mut span = info.tx_info.proof_facts;
    assert(!span.is_empty(), Errors::NO_PROOF_FACTS);
    let facts: ProofFacts = Serde::deserialize(ref span).expect(Errors::BAD_PROOF_FACTS);
    assert(span.is_empty(), Errors::BAD_PROOF_FACTS);
    assert(facts.program_variant == VIRTUAL_SNOS, Errors::BAD_VARIANT);
    assert(facts.starknet_os_output_version == VIRTUAL_SNOS0, Errors::BAD_OUTPUT_VERSION);
    facts
}

/// The hash the virtual OS reports for an L2-to-L1 message sent by `from` to address zero:
/// `poseidon(from, 0, payload.len(), ...payload)`.
pub fn message_hash(from: ContractAddress, payload: Span<felt252>) -> felt252 {
    let mut data = array![from.into(), 0];
    payload.serialize(ref data);
    poseidon_hash_span(data.span())
}

/// Whether `hash` is one of the messages the proof covers.
pub fn proves_message(facts: @ProofFacts, hash: felt252) -> bool {
    for h in facts.message_to_l1_hashes {
        if *h == hash {
            return true;
        }
    }
    false
}
