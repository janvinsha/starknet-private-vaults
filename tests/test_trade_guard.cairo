//! The trade guard on its own: what a shadow account must leave behind.

use openzeppelin_interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use private_vaults::mocks::dex::{IMockDexDispatcher, IMockDexDispatcherTrait};
use private_vaults::trade_guard::{ITradeGuardDispatcher, ITradeGuardDispatcherTrait};
use snforge_std::{start_cheat_caller_address, stop_cheat_caller_address};
use crate::utils::{EnvTrait, ONE_ETH, ONE_USDC, deploy_infrastructure, stranger};

fn sell_usdc(haircut_bps: u16, sell: u256, min_out: u256) {
    let env = deploy_infrastructure();
    let guard = ITradeGuardDispatcher { contract_address: env.guard };
    let dex = IMockDexDispatcher { contract_address: env.dex };
    dex.set_haircut_bps(haircut_bps);
    let trader = stranger();
    env.mint(env.usdc, trader, 3_000 * ONE_USDC);
    start_cheat_caller_address(env.guard, trader);
    guard.begin(env.usdc, env.weth);
    stop_cheat_caller_address(env.guard);
    start_cheat_caller_address(env.usdc, trader);
    IERC20Dispatcher { contract_address: env.usdc }.approve(env.dex, sell);
    stop_cheat_caller_address(env.usdc);
    start_cheat_caller_address(env.dex, trader);
    dex.swap(env.usdc, env.weth, sell, 0);
    stop_cheat_caller_address(env.dex);
    start_cheat_caller_address(env.guard, trader);
    guard.end(min_out);
    stop_cheat_caller_address(env.guard);
}

#[test]
fn test_fair_fill_passes() {
    sell_usdc(30, 3_000 * ONE_USDC, 990_000_000_000_000_000);
}

#[test]
#[should_panic(expected: 'Guard: below oracle price')]
fn test_unfair_fill_fails_even_with_low_min_out() {
    sell_usdc(200, 3_000 * ONE_USDC, 0);
}

#[test]
#[should_panic(expected: 'Guard: below min out')]
fn test_below_min_out_fails() {
    sell_usdc(30, 3_000 * ONE_USDC, ONE_ETH);
}

#[test]
#[should_panic(expected: 'Guard: token in not all sold')]
fn test_leftover_fails() {
    sell_usdc(30, 1_000 * ONE_USDC, 0);
}

#[test]
fn test_min_fair_out_uses_pragma_less_slippage() {
    let env = deploy_infrastructure();
    let guard = ITradeGuardDispatcher { contract_address: env.guard };
    assert_eq!(guard.min_fair_out(env.usdc, 3_000 * ONE_USDC, env.weth), 990_000_000_000_000_000);
    assert_eq!(guard.max_slippage_bps(), 100);
}

#[test]
#[should_panic(expected: 'Guard: no open trade')]
fn test_end_without_begin() {
    let env = deploy_infrastructure();
    ITradeGuardDispatcher { contract_address: env.guard }.end(0);
}

#[test]
#[should_panic(expected: 'Guard: trade already open')]
fn test_one_open_trade_per_trader() {
    let env = deploy_infrastructure();
    let guard = ITradeGuardDispatcher { contract_address: env.guard };
    guard.begin(env.usdc, env.weth);
    guard.begin(env.usdc, env.weth);
}

#[test]
#[should_panic(expected: 'Guard: same token')]
fn test_same_token() {
    let env = deploy_infrastructure();
    ITradeGuardDispatcher { contract_address: env.guard }.begin(env.usdc, env.usdc);
}

#[test]
#[should_panic(expected: 'Guard: token has no feed')]
fn test_unknown_token() {
    let env = deploy_infrastructure();
    let other = crate::utils::deploy_token("Other", "OTH", 18);
    ITradeGuardDispatcher { contract_address: env.guard }.begin(env.usdc, other);
}
