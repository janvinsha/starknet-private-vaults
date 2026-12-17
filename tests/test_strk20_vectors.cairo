//! Fixed vectors shared with `server/test/fixtures/strk20-vectors.json`, so the TypeScript
//! hashing in `server/src/nav.ts` and the Cairo hashing here cannot drift apart.

use private_vaults::approval::actions_hash;
use private_vaults::nav_hash::{
    TokenSnapshot, holdings_commitment, nav_output, nullifier_key_hash, snapshot_hash, tokens_hash,
};
use private_vaults::strk20::actions::{
    ClientAction, ComputeAndInvokeInput, CreateEncNoteInput, CreateOpenNoteInput, UseNoteInput,
    WithdrawInput,
};
use private_vaults::strk20::hashes;
use private_vaults::strk20::proof_facts::message_hash;
use private_vaults::strk20::shadow::{CollectPolicy, OpenNote};
use starknet::ContractAddress;
use starknet::account::Call;

const SENDER: felt252 = 0x5e4d;
const RECIPIENT: felt252 = 0xacc0;
const KEY: felt252 = 0x5eed0f7e57acc0;
const SENDER_KEY: felt252 = 0x5e4de4;
const TOKEN: felt252 = 0x7e7a;
const VAULT: felt252 = 0xa017;

fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

fn tokens() -> Span<TokenSnapshot> {
    array![
        TokenSnapshot {
            token: addr(0x1), scale: 1_000_000, price: 1_000_000, vault_balance: 600_000_000,
        },
        TokenSnapshot {
            token: addr(TOKEN),
            scale: 1_000_000_000_000_000_000,
            price: 3_000_000_000,
            vault_balance: 0,
        },
    ]
        .span()
}

#[test]
fn test_pool_hashes_match_typescript() {
    let public_key = hashes::derive_public_key(KEY);
    assert_eq!(public_key, 0x4051d164be7948f2b3f7fafb605d5bb9e94c17ac4eab47f3a74fd7c143d1f18);
    let ck = hashes::channel_key(addr(SENDER), SENDER_KEY, addr(RECIPIENT), public_key);
    assert_eq!(ck, 0x65083a3dbb773322b87b3239690294e6b9ce6d4084db4be89ce0e17ce6e5544);
    assert_eq!(
        hashes::channel_marker(ck, addr(SENDER), addr(RECIPIENT), public_key),
        0x23fbd4eab561a0dd21beaa9441f592bede9cbd079b21fe22d26c9cf36dec1fb,
    );
    assert_eq!(
        hashes::note_id(ck, addr(TOKEN), 3),
        0x13a677f95769e49dc0d09cae438d5c34022fe40cabbed245c1f3455696b871b,
    );
    assert_eq!(
        hashes::nullifier(ck, addr(TOKEN), 3, KEY),
        0x68595e31f2413a893c37cc578dcce03c8bac3400888b7247ecb87530ca4b1ae,
    );
    assert_eq!(
        hashes::encrypt_amount(123456789, 77, ck, addr(TOKEN), 3),
        0xc2e4381b71ebeb7bc37e5173585aea5f,
    );
}

#[test]
fn test_nav_output_matches_typescript() {
    let th = tokens_hash(tokens());
    assert_eq!(th, 0x4db39f6ef8db73327b6613dfd978f8631d7d1d262284a08420b0bc2289d547e);
    let sh = snapshot_hash(2, 2_000_000_000, th);
    assert_eq!(sh, 0x7393825deabcbb2c61c0a6e2822953fd768725e1c7366c45fdc01e8c649130a);
    // 600 USDC public plus a 250 USDC note, and 0.5 WETH in a note at $3,000.
    let totals = array![850_000_000_u256, 500_000_000_000_000_000_u256];
    let output = nav_output(
        addr(VAULT),
        2,
        sh,
        2_350_000_000,
        holdings_commitment(tokens(), totals.span(), 0x5),
        nullifier_key_hash(KEY),
    );
    let expected = array![
        0xa017, 0x2, 0x7393825deabcbb2c61c0a6e2822953fd768725e1c7366c45fdc01e8c649130a, 0x8c122780,
        0x0, 0x61486ad824355eb32da28c2597f52a6ef67bcb53d789e75fd01906318b5fee0,
        0x1fef28bf829c5488392ba0817d66b3b9844e4f8d33f9ca9487bcd6c703567be,
    ];
    assert_eq!(output, expected);
    assert_eq!(
        message_hash(addr(0xbeef), output.span()),
        0x72532a88e6c5b276efffb8e82217c969c4173c42761f5b9ee05a8ee91d1d02b,
    );
}

/// One shadow trade's actions, built the same way in `server/test/actions.test.ts`, so the hash
/// the signers approve in the browser is the hash the vault recomputes from the pool call.
#[test]
fn test_trade_actions_hash_matches_typescript() {
    let token_in = addr(0x1);
    let token_out = addr(TOKEN);
    let amount_in: u256 = 3_000_000_000;
    let min_out: u256 = 995_000_000_000_000_000;
    let mut begin = array![];
    (token_in, token_out).serialize(ref begin);
    let mut approve = array![0xde];
    amount_in.serialize(ref approve);
    let mut swap = array![];
    (token_in, token_out, amount_in, min_out).serialize(ref swap);
    let mut end = array![];
    min_out.serialize(ref end);
    let calls = array![
        Call { to: addr(0x6a), selector: selector!("begin"), calldata: begin.span() },
        Call { to: token_in, selector: selector!("approve"), calldata: approve.span() },
        Call { to: addr(0xde), selector: selector!("swap"), calldata: swap.span() },
        Call { to: addr(0x6a), selector: selector!("end"), calldata: end.span() },
    ];
    let notes = array![
        OpenNote { note_id: 0xabc, token: token_out, collect_policy: CollectPolicy::All },
    ]
        .span();
    let mut invoke = array![];
    (calls, notes).serialize(ref invoke);
    let actions = array![
        ClientAction::UseNote(UseNoteInput { channel_key: 0xc4, token: token_in, index: 0 }),
        ClientAction::CreateOpenNote(
            CreateOpenNoteInput {
                recipient_addr: addr(VAULT),
                recipient_public_key: 0x1234,
                token: token_out,
                index: 1,
                random: 'T',
            },
        ),
        ClientAction::Withdraw(
            WithdrawInput {
                to_addr: addr(0x5bad), token: token_in, amount: 3_000_000_000, random: 'T',
            },
        ),
        ClientAction::ComputeAndInvoke(
            ComputeAndInvokeInput {
                contract_address: addr(0xa1),
                compute_additional_data: array!['VEILFUND', 7].span(),
                invoke_additional_data: invoke.span(),
            },
        ),
        ClientAction::CreateEncNote(
            CreateEncNoteInput {
                recipient_addr: addr(VAULT),
                recipient_public_key: 0x1234,
                token: token_in,
                amount: 7_000_000_000,
                index: 2,
                salt: 77,
            },
        ),
    ]
        .span();
    let mut encoded = array![];
    actions.serialize(ref encoded);
    assert_eq!(
        actions_hash(encoded.span()),
        0x24a545f7da083c70153adb1f4482ff7f1ac06f7368a1f5f791c961dd8075730,
    );
}
