//! The pool's hashes, copied from `privacy::hashes` (version 1 tags).
//!
//! The vault's NAV reporter recomputes note ids and nullifiers from the vault account's keys,
//! reads the pool's storage through its views, and so proves which notes the vault owns and that
//! none of them is spent. Any drift from the pool's formulas would make every note look missing,
//! so the tests pin these against vectors built the same way the pool builds them.

use core::num::traits::Zero;
use core::poseidon::poseidon_hash_span;
use starknet::ContractAddress;
use crate::strk20::objects::OPEN_NOTE_SALT;

pub const CHANNEL_MARKER_TAG: felt252 = 'CHANNEL_MARKER_TAG:V1';
pub const CHANNEL_KEY_TAG: felt252 = 'CHANNEL_KEY_TAG:V1';
pub const NULLIFIER_TAG: felt252 = 'NULLIFIER_TAG:V1';
pub const NOTE_ID_TAG: felt252 = 'NOTE_ID_TAG:V1';
pub const ENC_AMOUNT_TAG: felt252 = 'ENC_AMOUNT_TAG:V1';

const TWO_POW_120: u128 = 0x1000000000000000000000000000000;

pub mod Errors {
    pub const ZERO_SALT: felt252 = 'STRK20: zero note salt';
    pub const BAD_PACKING: felt252 = 'STRK20: bad note packing';
}

/// `h(CHANNEL_KEY_TAG, sender_addr, sender_private_key, recipient_addr, recipient_public_key)`
pub fn channel_key(
    sender_addr: ContractAddress,
    sender_private_key: felt252,
    recipient_addr: ContractAddress,
    recipient_public_key: felt252,
) -> felt252 {
    poseidon_hash_span(
        array![
            CHANNEL_KEY_TAG, sender_addr.into(), sender_private_key, recipient_addr.into(),
            recipient_public_key,
        ]
            .span(),
    )
}

/// `h(CHANNEL_MARKER_TAG, channel_key, sender_addr, recipient_addr, recipient_public_key)`
pub fn channel_marker(
    channel_key: felt252,
    sender_addr: ContractAddress,
    recipient_addr: ContractAddress,
    recipient_public_key: felt252,
) -> felt252 {
    poseidon_hash_span(
        array![
            CHANNEL_MARKER_TAG, channel_key, sender_addr.into(), recipient_addr.into(),
            recipient_public_key,
        ]
            .span(),
    )
}

/// `h(NOTE_ID_TAG, channel_key, token, index, 0)`
pub fn note_id(channel_key: felt252, token: ContractAddress, index: u32) -> felt252 {
    poseidon_hash_span(array![NOTE_ID_TAG, channel_key, token.into(), index.into(), 0].span())
}

/// `h(NULLIFIER_TAG, channel_key, token, index, 0, owner_private_key)`
pub fn nullifier(
    channel_key: felt252, token: ContractAddress, index: u32, owner_private_key: felt252,
) -> felt252 {
    poseidon_hash_span(
        array![NULLIFIER_TAG, channel_key, token.into(), index.into(), 0, owner_private_key].span(),
    )
}

/// `h(ENC_AMOUNT_TAG, channel_key, token, index, 0, salt)`
pub fn enc_amount_hash(
    channel_key: felt252, token: ContractAddress, index: u32, salt: u128,
) -> felt252 {
    poseidon_hash_span(
        array![ENC_AMOUNT_TAG, channel_key, token.into(), index.into(), 0, salt.into()].span(),
    )
}

/// `salt * 2^128 + amount`, the pool's `pack`.
pub fn pack(salt: u128, amount: u128) -> felt252 {
    let packed = u256 { high: salt, low: amount };
    packed.try_into().expect(Errors::BAD_PACKING)
}

/// The pool's `unpack`: `(salt, amount)`, with the salt limited to 120 bits.
pub fn unpack(packed_value: felt252) -> (u128, u128) {
    let u256 { high, low } = packed_value.into();
    assert(high < TWO_POW_120, Errors::BAD_PACKING);
    (high, low)
}

/// Encrypts `amount` the way the pool does for an encrypted note.
pub fn encrypt_amount(
    amount: u128, salt: u128, channel_key: felt252, token: ContractAddress, index: u32,
) -> u128 {
    let key: u256 = enc_amount_hash(channel_key, token, index, salt).into();
    core::num::traits::WrappingAdd::wrapping_add(amount, key.low)
}

/// A note's amount: plain for an open note, decrypted for an encrypted one. Matches
/// `privacy::utils::decode_note_amount`.
pub fn decode_note_amount(
    packed_value: felt252, channel_key: felt252, token: ContractAddress, index: u32,
) -> u128 {
    let (salt, amount) = unpack(packed_value);
    assert(salt.is_non_zero(), Errors::ZERO_SALT);
    if salt == OPEN_NOTE_SALT {
        amount
    } else {
        let key: u256 = enc_amount_hash(channel_key, token, index, salt).into();
        core::num::traits::WrappingSub::wrapping_sub(amount, key.low)
    }
}

/// The x coordinate of `private_key * G` on the Stark curve: the public key the pool stores for a
/// registered user. Matches `privacy::utils::derive_public_key`.
pub fn derive_public_key(private_key: felt252) -> felt252 {
    let generator = core::ec::EcPointTrait::new(
        core::ec::stark_curve::GEN_X, core::ec::stark_curve::GEN_Y,
    )
        .expect('STRK20: bad generator');
    let point: core::ec::NonZeroEcPoint = core::ec::EcPointTrait::mul(generator, private_key)
        .try_into()
        .expect('STRK20: zero public key');
    core::ec::EcPointTrait::x(point)
}
