//! The SNIP-12 approval hash, checked against the vector `server/test/approval.test.ts` computes
//! with starknet.js, so a wallet's signature over the typed message is what the vault checks.

use private_vaults::approval::{actions_hash, approval_hash};

#[test]
fn test_approval_hash_matches_starknet_js() {
    let actions = actions_hash(array![1, 2, 3].span());
    assert_eq!(actions, 0x2f0d8840bcf3bc629598d8a6cc80cb7c0d9e52d93dab244bbf9cd0dca0ad082);
    let hash = approval_hash(
        'SN_SEPOLIA',
        0x1eade.try_into().unwrap(),
        0xa017.try_into().unwrap(),
        actions,
        1_700_000_000,
    );
    assert_eq!(hash, 0x1d849082faab9395b485bf69bb4f294c1cb8626a1d46182809a2c3788da6143);
}
