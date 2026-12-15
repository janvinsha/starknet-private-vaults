use openzeppelin_interfaces::erc20::IERC20DispatcherTrait;
use private_vaults::constants::VIRTUAL_SHARES;
use private_vaults::interfaces::vault::ICopyTradingVaultDispatcherTrait;
use private_vaults::mocks::erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use snforge_std::start_cheat_caller_address;
use crate::utils::{
    EnvTrait, ONE_USDC, WETH_PRICE, abs_diff, alice, bob, setup, setup_with_fees, treasury,
    zero_fees,
};

#[test]
fn test_first_deposit_mints_shares_net_of_entry_fee() {
    let env = setup();
    let assets = 1_000 * ONE_USDC;

    let shares = env.deposit_as(alice(), assets);

    // 0.5% entry fee: 5 USDC to the treasury, 995 USDC into the vault.
    let entry_fee = 5 * ONE_USDC;
    assert_eq!(env.balance_of(env.usdc, treasury()), entry_fee);
    assert_eq!(env.balance_of(env.usdc, env.vault), assets - entry_fee);
    assert_eq!(env.vault().total_assets(), assets - entry_fee);
    assert_eq!(shares, (assets - entry_fee) * VIRTUAL_SHARES);
    assert_eq!(env.shares().balance_of(alice()), shares);
}

#[test]
fn test_later_deposit_is_priced_at_net_asset_value() {
    let env = setup_with_fees(zero_fees());
    let alice_shares = env.deposit_as(alice(), 3_000 * ONE_USDC);

    // The leader buys 1 WETH with the whole vault, then WETH doubles: NAV is now 6,000 USDC.
    env.swap_as_leader(env.usdc, env.weth, 3_000 * ONE_USDC, 0);
    env.set_price(env.weth, 2 * WETH_PRICE);
    assert_eq!(env.vault().total_assets(), 6_000 * ONE_USDC);

    // Bob pays twice as much for the same stake.
    let bob_shares = env.deposit_as(bob(), 6_000 * ONE_USDC);
    assert!(abs_diff(bob_shares, alice_shares) <= VIRTUAL_SHARES);
}

#[test]
fn test_preview_deposit_matches_deposit() {
    let env = setup();
    env.deposit_as(alice(), 500 * ONE_USDC);

    let assets = 250 * ONE_USDC;
    let preview = env.vault().preview_deposit(assets);
    assert_eq!(env.deposit_as(bob(), assets), preview);
}

#[test]
#[should_panic(expected: 'Vault: slippage exceeded')]
fn test_deposit_reverts_below_min_shares() {
    let env = setup();
    let assets = 100 * ONE_USDC;
    env.fund_and_approve(alice(), assets);
    let preview = env.vault().preview_deposit(assets);

    start_cheat_caller_address(env.vault, alice());
    env.vault().deposit(assets, alice(), preview + 1);
}

#[test]
#[should_panic(expected: 'Vault: zero amount')]
fn test_deposit_reverts_on_zero_assets() {
    let env = setup();
    start_cheat_caller_address(env.vault, alice());
    env.vault().deposit(0, alice(), 0);
}

#[test]
#[should_panic(expected: 'Pausable: paused')]
fn test_deposit_reverts_when_paused() {
    let env = setup();
    env.as_owner_pause();
    env.deposit_as(alice(), 100 * ONE_USDC);
}

#[test]
fn test_donation_cannot_steal_from_next_depositor() {
    let env = setup_with_fees(zero_fees());

    // The attacker deposits one base unit, then donates 10,000 USDC straight to the vault.
    env.deposit_as(bob(), 1);
    IMockERC20Dispatcher { contract_address: env.usdc }.mint(env.vault, 10_000 * ONE_USDC);

    let deposit = 10_000 * ONE_USDC;
    let shares = env.deposit_as(alice(), deposit);
    assert!(shares > 0);

    let payout = *env.vault().preview_redeem(shares).at(0);
    assert!(payout.amount >= deposit * 999 / 1_000);
}
