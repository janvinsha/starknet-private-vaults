//! The NAV program: proves what the vault owns without showing it.
//!
//! It runs off-chain inside the Cairo VM (see `nav_program/` for the executable wrapper) and
//! is proven with Stwo. Given the snapshot the vault recorded and the vault account's notes,
//! it checks that every note it counts:
//!
//! - is in the pool's note tree under the root the vault will check on chain,
//! - belongs to the vault account, and
//! - has not been spent, by proving its nullifier is absent from the pool's nullifier tree,
//!
//! then prices notes plus public balances at the snapshot's prices. The output is the seven
//! felts `nav_hash::nav_output` describes, which the vault rebuilds and checks against the
//! verifier's fact registry.
//!
//! Stand-in: STRK20's own note commitment, nullifier and tree formats are not public yet. The
//! formats below model them closely (Poseidon commitments, an append-only note tree, an
//! indexed nullifier tree) and live only in this file, so swapping in the real ones changes
//! nothing else. The pool root the vault checks is `poseidon(note_root, nullifier_root)`.
//!
//! Soundness, not completeness: the proof shows every counted note is real, owned and unspent.
//! It cannot show that no note was left out, so a prover could only understate NAV. The
//! guardian runs the prover, and the holdings commitment lets an auditor with the viewing key
//! check the full list later.

use core::dict::{Felt252Dict, Felt252DictTrait};
use core::poseidon::poseidon_hash_span;
use starknet::ContractAddress;
use crate::math;
use crate::nav_hash::{TokenSnapshot, nav_output, snapshot_hash, tokens_hash};

/// Depth of the note tree and the nullifier tree.
pub const TREE_DEPTH: u32 = 20;
pub const NOTE_TAG: felt252 = 'PV_NOTE';
pub const NULLIFIER_TAG: felt252 = 'PV_NULLIFIER';
pub const NULLIFIER_LEAF_TAG: felt252 = 'PV_NF_LEAF';
pub const NULLIFIER_KEY_TAG: felt252 = 'PV_NK';

pub mod Errors {
    pub const BAD_TOKEN_INDEX: felt252 = 'NAV: bad token index';
    pub const BAD_PATH: felt252 = 'NAV: bad merkle path length';
    pub const NOTE_NOT_IN_TREE: felt252 = 'NAV: note not in tree';
    pub const NOTE_ORDER: felt252 = 'NAV: notes out of order';
    pub const NULLIFIER_SPENT: felt252 = 'NAV: note already spent';
    pub const BAD_LOW_LEAF: felt252 = 'NAV: bad low leaf';
    pub const PROOF_COUNT: felt252 = 'NAV: one absence proof per note';
}

/// A note the vault account owns.
#[derive(Drop, Serde, Debug)]
pub struct NoteInput {
    /// Index into the snapshot's tokens.
    pub token_index: u32,
    pub amount: u128,
    pub salt: felt252,
    pub leaf_index: u64,
    /// Sibling hashes from the leaf up, `TREE_DEPTH` long.
    pub path: Span<felt252>,
}

/// The nullifier-tree leaf just below a note's nullifier, proving the nullifier is absent.
#[derive(Drop, Serde, Debug)]
pub struct AbsenceProof {
    pub value: felt252,
    /// Next value in the sorted list, or 0 for the last leaf.
    pub next_value: felt252,
    pub leaf_index: u64,
    pub path: Span<felt252>,
}

#[derive(Drop, Serde, Debug)]
pub struct NavInput {
    pub epoch: u64,
    pub total_supply: u256,
    pub tokens: Span<TokenSnapshot>,
    pub owner: ContractAddress,
    pub nullifier_key: felt252,
    pub note_root: felt252,
    pub nullifier_root: felt252,
    pub notes: Span<NoteInput>,
    pub absence_proofs: Span<AbsenceProof>,
    pub holdings_salt: felt252,
}

/// The program's public output. Serializes to exactly `nav_hash::nav_output`.
#[derive(Copy, Drop, Serde, Debug, PartialEq)]
pub struct NavOutput {
    pub epoch: u64,
    pub snapshot_hash: felt252,
    pub pool_root: felt252,
    pub nav: u256,
    pub holdings_commitment: felt252,
    pub nullifier_key_hash: felt252,
}

pub fn note_commitment(
    owner: ContractAddress, token: ContractAddress, amount: u128, salt: felt252,
) -> felt252 {
    poseidon_hash_span(array![NOTE_TAG, owner.into(), token.into(), amount.into(), salt].span())
}

pub fn nullifier(commitment: felt252, nullifier_key: felt252) -> felt252 {
    poseidon_hash_span(array![NULLIFIER_TAG, commitment, nullifier_key].span())
}

pub fn nullifier_key_hash(nullifier_key: felt252) -> felt252 {
    poseidon_hash_span(array![NULLIFIER_KEY_TAG, nullifier_key].span())
}

pub fn nullifier_leaf(value: felt252, next_value: felt252) -> felt252 {
    poseidon_hash_span(array![NULLIFIER_LEAF_TAG, value, next_value].span())
}

pub fn pool_root(note_root: felt252, nullifier_root: felt252) -> felt252 {
    poseidon_hash_span(array![note_root, nullifier_root].span())
}

pub fn hash_pair(left: felt252, right: felt252) -> felt252 {
    poseidon_hash_span(array![left, right].span())
}

/// Root of a `TREE_DEPTH` tree with `leaf` at `index` and the given siblings.
pub fn merkle_root(leaf: felt252, index: u64, path: Span<felt252>) -> felt252 {
    assert(path.len() == TREE_DEPTH, Errors::BAD_PATH);
    let mut node = leaf;
    let mut position = index;
    for sibling in path {
        node =
            if position % 2 == 0 {
                hash_pair(node, *sibling)
            } else {
                hash_pair(*sibling, node)
            };
        position /= 2;
    }
    assert(position == 0, Errors::BAD_PATH);
    node
}

/// `poseidon(n, token_0, total_0, ..., salt)`: hides the holdings until the salt is shown.
pub fn holdings_commitment(
    tokens: Span<TokenSnapshot>, totals: Span<u256>, salt: felt252,
) -> felt252 {
    let mut data = array![tokens.len().into()];
    let mut i = 0;
    while i < tokens.len() {
        data.append((*tokens.at(i).token).into());
        let total = *totals.at(i);
        data.append(total.low.into());
        data.append(total.high.into());
        i += 1;
    }
    data.append(salt);
    poseidon_hash_span(data.span())
}

pub fn run(input: NavInput) -> NavOutput {
    let n_tokens = input.tokens.len();
    let mut totals: Array<u256> = array![];
    for token in input.tokens {
        totals.append(*token.vault_balance + *token.account_balance);
    }
    assert(input.absence_proofs.len() == input.notes.len(), Errors::PROOF_COUNT);
    // Note sums per token index. Sums of u128 amounts always fit in a felt.
    let mut per_token: Felt252Dict<felt252> = Default::default();
    let mut previous_leaf: Option<u64> = Option::None;
    let mut i = 0;
    while i < input.notes.len() {
        let note = input.notes.at(i);
        // Strictly increasing leaf indices stop a note from being counted twice.
        if let Option::Some(previous) = previous_leaf {
            assert(*note.leaf_index > previous, Errors::NOTE_ORDER);
        }
        previous_leaf = Option::Some(*note.leaf_index);

        assert(*note.token_index < n_tokens, Errors::BAD_TOKEN_INDEX);
        let token = *input.tokens.at(*note.token_index).token;
        let commitment = note_commitment(input.owner, token, *note.amount, *note.salt);
        assert(
            merkle_root(commitment, *note.leaf_index, *note.path) == input.note_root,
            Errors::NOTE_NOT_IN_TREE,
        );

        let nf = nullifier(commitment, input.nullifier_key);
        assert_absent(nf, input.absence_proofs.at(i), input.nullifier_root);

        let key: felt252 = (*note.token_index).into();
        let current: u256 = per_token.get(key).into();
        let updated = current + (*note.amount).into();
        per_token.insert(key, updated.try_into().unwrap());
        i += 1;
    }

    let mut nav: u256 = 0;
    let mut all_totals = array![];
    let mut t = 0;
    while t < n_tokens {
        let token = input.tokens.at(t);
        let t_key: felt252 = t.into();
        let notes: u256 = per_token.get(t_key).into();
        let total = *totals.at(t) + notes;
        all_totals.append(total);
        nav += math::mul_div_down(total, *token.price, *token.scale);
        t += 1;
    }

    let tokens_hash = tokens_hash(input.tokens);
    NavOutput {
        epoch: input.epoch,
        snapshot_hash: snapshot_hash(input.epoch, input.total_supply, tokens_hash),
        pool_root: pool_root(input.note_root, input.nullifier_root),
        nav,
        holdings_commitment: holdings_commitment(
            input.tokens, all_totals.span(), input.holdings_salt,
        ),
        nullifier_key_hash: nullifier_key_hash(input.nullifier_key),
    }
}

/// `run`'s output as the felts the vault checks.
pub fn run_to_felts(input: NavInput) -> Array<felt252> {
    let output = run(input);
    nav_output(
        output.epoch,
        output.snapshot_hash,
        output.pool_root,
        output.nav,
        output.holdings_commitment,
        output.nullifier_key_hash,
    )
}

/// Checks `nf` is absent from the indexed nullifier tree: the low leaf is in the tree and
/// `value < nf < next_value` (or `next_value == 0` for the largest leaf).
fn assert_absent(nf: felt252, proof: @AbsenceProof, nullifier_root: felt252) {
    let nf_u: u256 = nf.into();
    let value: u256 = (*proof.value).into();
    let next: u256 = (*proof.next_value).into();
    assert(value < nf_u, Errors::NULLIFIER_SPENT);
    assert(*proof.next_value == 0 || nf_u < next, Errors::NULLIFIER_SPENT);
    let leaf = nullifier_leaf(*proof.value, *proof.next_value);
    assert(
        merkle_root(leaf, *proof.leaf_index, *proof.path) == nullifier_root, Errors::BAD_LOW_LEAF,
    );
}
