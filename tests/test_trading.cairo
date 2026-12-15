use openzeppelin_interfaces::erc20::IERC20DispatcherTrait;
use private_vaults::interfaces::vault::{
    ICopyTradingVaultDispatcherTrait, IVaultTradingDispatcherTrait,
};
use private_vaults::vault::CopyTradingVault;
use snforge_std::{EventSpyAssertionsTrait, spy_events, start_cheat_caller_address};
use crate::utils::{
    EnvTrait, ONE_ETH, ONE_USDC, alice, deploy_token, leader, setup_with_fees, zero_fees,
};

#[test]
fn test_leader_swap_moves_holdings_and_keeps_nav() {
    let env = setup_with_fees(zero_fees());
    env.deposit_as(alice(), 3_000 * ONE_USDC);
    let mut spy = spy_events();

    let amount_out = env.swap_as_leader(env.usdc, env.weth, 1_500 * ONE_USDC, 0);

    assert_eq!(amount_out, ONE_ETH / 2);
    assert_eq!(env.balance_of(env.usdc, env.vault), 1_500 * ONE_USDC);
    assert_eq!(env.balance_of(env.weth, env.vault), ONE_ETH / 2);
    assert_eq!(env.vault().total_assets(), 3_000 * ONE_USDC);

    let expected = CopyTradingVault::Event::TradeExecuted(
        CopyTradingVault::TradeExecuted {
            leader: leader(),
            token_in: env.usdc,
            token_out: env.weth,
            amount_in: 1_500 * ONE_USDC,
            amount_out,
        },
    );
    spy.assert_emitted(@array![(env.vault, expected)]);
}

#[test]
fn test_swap_clears_adapter_allowance() {
    let env = setup_with_fees(zero_fees());
    env.deposit_as(alice(), 1_000 * ONE_USDC);

    env.swap_as_leader(env.usdc, env.strk, 1_000 * ONE_USDC, 0);

    let usdc = openzeppelin_interfaces::erc20::IERC20Dispatcher { contract_address: env.usdc };
    assert_eq!(usdc.allowance(env.vault, env.adapter), 0);
}

#[test]
fn test_swap_within_max_slippage_succeeds() {
    let env = setup_with_fees(zero_fees());
    env.deposit_as(alice(), 3_000 * ONE_USDC);
    // The venue fills 0.5% below the oracle; the vault allows up to 1%.
    env.set_haircut_bps(50);

    let amount_out = env.swap_as_leader(env.usdc, env.weth, 3_000 * ONE_USDC, 0);

    assert_eq!(amount_out, ONE_ETH * 995 / 1_000);
}

#[test]
#[should_panic(expected: 'Vault: insufficient output')]
fn test_swap_reverts_below_oracle_floor() {
    let env = setup_with_fees(zero_fees());
    env.deposit_as(alice(), 3_000 * ONE_USDC);
    // The venue fills 2% below the oracle, past the vault's 1% limit.
    env.set_haircut_bps(200);

    env.swap_as_leader(env.usdc, env.weth, 3_000 * ONE_USDC, 0);
}

#[test]
#[should_panic(expected: 'Vault: insufficient output')]
fn test_swap_respects_leader_min_amount_out() {
    let env = setup_with_fees(zero_fees());
    env.deposit_as(alice(), 3_000 * ONE_USDC);

    env.swap_as_leader(env.usdc, env.weth, 3_000 * ONE_USDC, ONE_ETH + 1);
}

#[test]
#[should_panic(expected: 'Vault: caller is not leader')]
fn test_swap_reverts_for_non_leader() {
    let env = setup_with_fees(zero_fees());
    env.deposit_as(alice(), 1_000 * ONE_USDC);

    start_cheat_caller_address(env.vault, alice());
    env.trading().execute_swap(env.usdc, env.weth, ONE_USDC, 0, array![].span());
}

#[test]
#[should_panic(expected: 'Vault: token not allowed')]
fn test_swap_reverts_for_unlisted_token() {
    let env = setup_with_fees(zero_fees());
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    let unlisted = deploy_token("Unlisted", "NOPE", 18);

    env.swap_as_leader(env.usdc, unlisted, ONE_USDC, 0);
}

#[test]
#[should_panic(expected: 'Vault: same token')]
fn test_swap_reverts_for_same_token() {
    let env = setup_with_fees(zero_fees());
    env.deposit_as(alice(), 1_000 * ONE_USDC);

    env.swap_as_leader(env.usdc, env.usdc, ONE_USDC, 0);
}

#[test]
#[should_panic(expected: 'Pausable: paused')]
fn test_swap_reverts_when_paused() {
    let env = setup_with_fees(zero_fees());
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.as_owner_pause();

    env.swap_as_leader(env.usdc, env.weth, ONE_USDC, 0);
}
