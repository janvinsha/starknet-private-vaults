//! The NAV reporter against the pool's storage: what it counts, and what it refuses.

use private_vaults::interfaces::nav_reporter::{INavReporterDispatcherTrait, NoteOpening};
use private_vaults::interfaces::private_vault::IPrivateVaultNavDispatcherTrait;
use private_vaults::mocks::privacy_pool::IMockPrivacyPoolDispatcherTrait;
use private_vaults::strk20::hashes;
use private_vaults::strk20::objects::Note;
use snforge_std::signature::KeyPairTrait;
use snforge_std::signature::stark_curve::StarkCurveKeyPairImpl;
use crate::utils::{
    Env, EnvTrait, HeldNote, ONE_ETH, ONE_USDC, POOL_KEY, alice, report_from_output, setup,
};

/// A registered vault with 1,000 USDC public, half a WETH in an encrypted note and half in an
/// open note, and a snapshot taken.
fn snapshotted() -> (Env, Span<HeldNote>) {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    let half: u128 = (ONE_ETH / 2).try_into().unwrap();
    env.mint(env.weth, env.vault, half.into());
    let enc = env.shield(env.weth, half, 0);
    // An open note, as a trade leaves it.
    env
        .mock_pool()
        .write_note(
            hashes::note_id(env.own_channel(), env.weth, 1),
            Note { packed_value: hashes::pack(1, half), token: env.weth },
        );
    let open = HeldNote { token: env.weth, index: 1, amount: half };
    env.nav().snapshot();
    (env, array![enc, open].span())
}

#[test]
fn test_counts_open_and_encrypted_notes() {
    let (env, notes) = snapshotted();
    let report = report_from_output(env.reporter().compute_nav(env.nav_input(notes)).span());
    // 1,000 USDC public plus 1 WETH at $3,000.
    assert_eq!(report.nav, 4_000 * ONE_USDC);
}

#[test]
fn test_leaving_out_a_note_only_lowers_nav() {
    let (env, notes) = snapshotted();
    let report = report_from_output(
        env.reporter().compute_nav(env.nav_input(notes.slice(0, 1))).span(),
    );
    assert_eq!(report.nav, 2_500 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'NAV: key is not the vault key')]
fn test_rejects_another_key() {
    let (env, notes) = snapshotted();
    let mut input = env.nav_input(notes);
    input.owner_private_key = POOL_KEY + 1;
    env.reporter().compute_nav(input);
}

#[test]
#[should_panic(expected: 'NAV: vault not registered')]
fn test_rejects_unregistered_vault() {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.nav().snapshot();
    env.reporter().compute_nav(env.nav_input(array![].span()));
}

#[test]
#[should_panic(expected: 'NAV: no snapshot')]
fn test_rejects_vault_without_snapshot() {
    let env = setup();
    env.register();
    env.reporter().compute_nav(env.nav_input(array![].span()));
}

#[test]
#[should_panic(expected: 'NAV: note already spent')]
fn test_rejects_spent_note() {
    let (env, notes) = snapshotted();
    env.mock_pool().use_note(hashes::nullifier(env.own_channel(), env.weth, 0, POOL_KEY));
    env.reporter().compute_nav(env.nav_input(notes));
}

#[test]
#[should_panic(expected: 'NAV: channel not to vault')]
fn test_rejects_note_from_another_channel() {
    let (env, notes) = snapshotted();
    let mut input = env.nav_input(notes.slice(0, 1));
    let opening = *input.notes.at(0);
    // A note on a channel to someone else: its marker for the vault does not exist.
    let other_ck = 'OTHER_CHANNEL';
    env
        .mock_pool()
        .write_note(
            hashes::note_id(other_ck, env.weth, 0),
            Note { packed_value: hashes::pack(1, 1), token: env.weth },
        );
    input.notes = array![NoteOpening { channel_key: other_ck, ..opening }].span();
    env.reporter().compute_nav(input);
}

#[test]
#[should_panic(expected: 'NAV: notes out of order')]
fn test_rejects_counting_a_note_twice() {
    let (env, notes) = snapshotted();
    let mut input = env.nav_input(notes.slice(0, 1));
    let opening = *input.notes.at(0);
    input.notes = array![opening, opening].span();
    env.reporter().compute_nav(input);
}

#[test]
#[should_panic(expected: 'NAV: note not found')]
fn test_rejects_missing_note() {
    let (env, _) = snapshotted();
    let missing = HeldNote { token: env.weth, index: 7, amount: 0 };
    env.reporter().compute_nav(env.nav_input(array![missing].span()));
}

#[test]
#[should_panic(expected: 'NAV: note token mismatch')]
fn test_rejects_open_note_of_another_token() {
    let (env, _) = snapshotted();
    env
        .mock_pool()
        .write_note(
            hashes::note_id(env.own_channel(), env.strk, 3),
            Note { packed_value: hashes::pack(1, 5), token: env.weth },
        );
    let wrong = HeldNote { token: env.strk, index: 3, amount: 0 };
    env.reporter().compute_nav(env.nav_input(array![wrong].span()));
}

#[test]
#[should_panic(expected: 'NAV: tokens not snapshot')]
fn test_rejects_other_prices() {
    let (env, notes) = snapshotted();
    env.set_eth_price(1);
    env.reporter().compute_nav(env.nav_input(notes));
}

#[test]
fn test_public_key_matches_stark_curve() {
    let pair = KeyPairTrait::<felt252, felt252>::from_secret_key(POOL_KEY);
    assert_eq!(hashes::derive_public_key(POOL_KEY), pair.public_key);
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
