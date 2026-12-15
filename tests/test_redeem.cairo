use openzeppelin_interfaces::erc20::IERC20DispatcherTrait;
use private_vaults::interfaces::vault::ICopyTradingVaultDispatcherTrait;
use private_vaults::math::bps_of_up;
use crate::utils::{
    EnvTrait, ONE_ETH, ONE_USDC, abs_diff, alice, bob, default_fees, setup, setup_with_fees,
    treasury, zero_fees,
};

#[test]
fn test_redeem_pays_pro_rata_in_kind() {
    let env = setup_with_fees(zero_fees());
    let alice_shares = env.deposit_as(alice(), 3_000 * ONE_USDC);
    env.deposit_as(bob(), 3_000 * ONE_USDC);
    // Half the vault goes into WETH: 3,000 USDC buys exactly 1 WETH.
    env.swap_as_leader(env.usdc, env.weth, 3_000 * ONE_USDC, 0);

    let payouts = env.redeem_as(alice(), alice_shares);

    // Alice owns half the vault, so she gets half of each holding.
    assert_eq!(payouts.len(), 3);
    assert!(abs_diff(env.balance_of(env.usdc, alice()), 1_500 * ONE_USDC) <= 1);
    assert!(abs_diff(env.balance_of(env.weth, alice()), ONE_ETH / 2) <= ONE_ETH / 1_000_000);
    assert_eq!(env.balance_of(env.strk, alice()), 0);
    assert_eq!(env.shares().balance_of(alice()), 0);
}

#[test]
fn test_exit_fee_is_paid_in_shares_to_treasury() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);

    env.redeem_as(alice(), shares);

    let exit_fee_shares = bps_of_up(shares, default_fees().exit_fee_bps);
    assert_eq!(env.shares().balance_of(treasury()), exit_fee_shares);
    assert_eq!(env.shares().balance_of(alice()), 0);
    assert_eq!(env.shares().total_supply(), exit_fee_shares);
}

#[test]
fn test_preview_redeem_matches_redeem() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.swap_as_leader(env.usdc, env.strk, 400 * ONE_USDC, 0);

    let preview = env.vault().preview_redeem(shares / 2);
    let payouts = env.redeem_as(alice(), shares / 2);
    assert_eq!(payouts, preview);
}

#[test]
fn test_redeem_still_works_while_paused() {
    let env = setup_with_fees(zero_fees());
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.as_owner_pause();

    env.redeem_as(alice(), shares);

    assert_eq!(env.balance_of(env.usdc, alice()), 1_000 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'ERC20: insufficient balance')]
fn test_redeem_reverts_above_balance() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.redeem_as(alice(), shares + 1);
}

#[test]
#[should_panic(expected: 'Vault: zero amount')]
fn test_redeem_reverts_on_zero_shares() {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.redeem_as(alice(), 0);
}
