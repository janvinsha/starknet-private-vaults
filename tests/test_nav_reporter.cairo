//! The NAV reporter against the pool's storage: what it counts, and what it refuses.

use private_vaults::interfaces::nav_reporter::{INavReporterDispatcherTrait, NoteOpening};
use private_vaults::interfaces::private_vault::IPrivateVaultNavDispatcherTrait;
use private_vaults::mocks::privacy_pool::IMockPrivacyPoolDispatcherTrait;
use private_vaults::nav_hash::TokenSnapshot;
use private_vaults::strk20::hashes;
use snforge_std::signature::KeyPairTrait;
use snforge_std::signature::stark_curve::StarkCurveKeyPairImpl;
use crate::private_utils::{
    OWNER_KEY, PEnv, PEnvTrait, enc_note, open_note, psetup, report_from_output, sender,
};
use crate::utils::{ONE_ETH, ONE_USDC, alice};

/// A vault with 1,000 USDC deposited and a snapshot taken.
fn snapshotted() -> (PEnv, Span<TokenSnapshot>) {
    let env = psetup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.nav().snapshot();
    (env, env.token_snapshots())
}

#[test]
fn test_counts_open_and_encrypted_notes() {
    let (env, tokens) = snapshotted();
    let half: u128 = (ONE_ETH / 2).try_into().unwrap();
    let input = env
        .nav_input(array![open_note(env.weth, half), enc_note(env.weth, half)].span(), tokens);
    let report = report_from_output(env.reporter().compute_nav(input).span());
    // 1,000 USDC public plus 1 WETH at $3,000.
    assert_eq!(report.nav, 4_000 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'NAV: key is not the account key')]
fn test_rejects_another_key() {
    let (env, tokens) = snapshotted();
    let mut input = env.nav_input(array![].span(), tokens);
    input.owner_private_key = OWNER_KEY + 1;
    env.reporter().compute_nav(input);
}

#[test]
#[should_panic(expected: 'NAV: note already spent')]
fn test_rejects_spent_note() {
    let (env, tokens) = snapshotted();
    let input = env.nav_input(array![open_note(env.weth, 1)].span(), tokens);
    let opening = *input.notes.at(0);
    env.mock_pool().use_note(hashes::nullifier(opening.channel_key, env.weth, 0, OWNER_KEY));
    env.reporter().compute_nav(input);
}

#[test]
#[should_panic(expected: 'NAV: channel not to vault')]
fn test_rejects_note_from_another_channel() {
    let (env, tokens) = snapshotted();
    let mut input = env.nav_input(array![open_note(env.weth, 1)].span(), tokens);
    let opening = *input.notes.at(0);
    // A note on a channel to someone else: its marker for the vault account does not exist.
    let other_ck = 'OTHER_CHANNEL';
    env
        .mock_pool()
        .write_note(
            hashes::note_id(other_ck, env.weth, 0),
            private_vaults::strk20::objects::Note {
                packed_value: hashes::pack(1, 1), token: env.weth,
            },
        );
    input.notes = array![NoteOpening { channel_key: other_ck, ..opening }].span();
    env.reporter().compute_nav(input);
}

#[test]
#[should_panic(expected: 'NAV: notes out of order')]
fn test_rejects_counting_a_note_twice() {
    let (env, tokens) = snapshotted();
    let mut input = env.nav_input(array![open_note(env.weth, 1)].span(), tokens);
    let opening = *input.notes.at(0);
    input.notes = array![opening, opening].span();
    env.reporter().compute_nav(input);
}

#[test]
#[should_panic(expected: 'NAV: note not found')]
fn test_rejects_missing_note() {
    let (env, tokens) = snapshotted();
    let mut input = env.nav_input(array![].span(), tokens);
    input
        .notes =
            array![
                NoteOpening {
                    sender: sender(), channel_key: env.channel_key(), token_index: 1, index: 0
                },
            ]
        .span();
    env.reporter().compute_nav(input);
}

#[test]
#[should_panic(expected: 'NAV: tokens not snapshot')]
fn test_rejects_other_prices() {
    let (env, tokens) = snapshotted();
    env.set_price(env.weth, 1);
    let input = env.nav_input(array![].span(), env.token_snapshots());
    let _ = tokens;
    env.reporter().compute_nav(input);
}

#[test]
fn test_public_key_matches_stark_curve() {
    let pair = KeyPairTrait::<felt252, felt252>::from_secret_key(OWNER_KEY);
    assert_eq!(hashes::derive_public_key(OWNER_KEY), pair.public_key);
}

#[test]
#[fuzzer(runs: 64)]
fn test_fuzz_encrypted_amount_round_trips(amount: u128, salt: u64, index: u32) {
    let salt: u128 = salt.into() + 2;
    let ck = 'CK';
    let token = 'TOKEN'.try_into().unwrap();
    let packed = hashes::pack(salt, hashes::encrypt_amount(amount, salt, ck, token, index));
    assert_eq!(hashes::decode_note_amount(packed, ck, token, index), amount);
    assert_eq!(hashes::decode_note_amount(hashes::pack(1, amount), ck, token, index), amount);
}
