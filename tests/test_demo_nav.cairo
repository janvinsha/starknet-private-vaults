//! The demo NAV path: until prover access exists, the factory can name a verifier that accepts
//! the guardian's NAV without a STARK proof. Zero puts the proof requirement back.

use core::num::traits::Zero;
use openzeppelin_interfaces::erc20::IERC20DispatcherTrait;
use private_vaults::constants::GUARDIAN_CHANGE_DELAY;
use private_vaults::interfaces::factory::IVaultFactoryDispatcherTrait;
use private_vaults::interfaces::nav_reporter::INavReporterDispatcherTrait;
use private_vaults::interfaces::private_vault::{
    IPrivateVaultDispatcherTrait, IPrivateVaultNavDispatcherTrait,
    IPrivateVaultOperationsDispatcherTrait,
};
use private_vaults::math;
use private_vaults::private_vault::PrivateVault::JOINT;
use private_vaults::types::{TokenAmount, WithdrawalStatus};
use private_vaults::mocks::privacy_pool::IMockPrivacyPoolDispatcherTrait;
use snforge_std::{start_cheat_caller_address, stop_cheat_caller_address};
use crate::utils::{
    Env, EnvTrait, HeldNote, ONE_USDC, alice, deploy, factory_owner, report_from_output, setup,
    stranger,
};

fn with_demo_verifier() -> Env {
    let env = setup();
    let verifier = deploy("DemoNavVerifier", array![]);
    start_cheat_caller_address(env.factory, factory_owner());
    env.factory().set_nav_verifier(verifier);
    stop_cheat_caller_address(env.factory);
    env.warp(GUARDIAN_CHANGE_DELAY);
    assert_eq!(env.factory().nav_verifier(), verifier);
    env
}

/// Snapshot, then compute the NAV with the reporter as a plain call, as the guardian service does.
fn post_nav_as(env: @Env, who: starknet::ContractAddress) {
    post_nav_with(env, who, array![].span());
}

fn post_nav_with(env: @Env, who: starknet::ContractAddress, notes: Span<HeldNote>) {
    env.nav().snapshot();
    let output = env.reporter().compute_nav(env.nav_input(notes));
    let report = report_from_output(output.span());
    start_cheat_caller_address(*env.vault, who);
    env.nav().submit_nav(report);
    stop_cheat_caller_address(*env.vault);
}

#[test]
fn test_guardian_posts_demo_nav() {
    let env = with_demo_verifier();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    post_nav_as(@env, env.guardian);
    assert_eq!(env.nav().checkpoint_count(), 1);
}

#[test]
#[should_panic(expected: 'Vault: NAV proof not verified')]
fn test_stranger_cannot_post_demo_nav() {
    let env = with_demo_verifier();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    post_nav_as(@env, stranger());
}

#[test]
fn test_verifier_waits_for_the_delay() {
    let env = setup();
    let verifier = deploy("DemoNavVerifier", array![]);
    start_cheat_caller_address(env.factory, factory_owner());
    env.factory().set_nav_verifier(verifier);
    stop_cheat_caller_address(env.factory);
    assert!(env.factory().nav_verifier().is_zero());
    let (pending, scheduled, _) = env.factory().pending_nav_verifier();
    assert_eq!(pending, verifier);
    assert!(scheduled);
}

#[test]
#[should_panic(expected: 'Factory: caller is not owner')]
fn test_only_owner_sets_verifier() {
    let env = setup();
    start_cheat_caller_address(env.factory, stranger());
    env.factory().set_nav_verifier(stranger());
}

/// Setting the verifier back to zero requires a real proof again.
#[test]
#[should_panic]
fn test_zero_verifier_requires_proof_again() {
    let env = with_demo_verifier();
    start_cheat_caller_address(env.factory, factory_owner());
    env.factory().set_nav_verifier(Zero::zero());
    stop_cheat_caller_address(env.factory);
    env.warp(GUARDIAN_CHANGE_DELAY);
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    post_nav_as(@env, env.guardian);
}

/// The Sepolia demo pool is deployed without its test setters, so nobody can write notes into it.
#[test]
#[should_panic(expected: 'Pool: test setters off')]
fn test_demo_pool_refuses_direct_writes() {
    let pool = deploy("MockPrivacyPool", array![0]);
    private_vaults::mocks::privacy_pool::IMockPrivacyPoolDispatcher { contract_address: pool }
        .open_channel('ANY');
}

/// The whole Sepolia demo, as `deploy.mjs demo` runs it: stake, deposit, shield, a guardian NAV,
/// a co-signed trade into a fresh shadow account, an unshield, a withdrawal request, a second
/// NAV, and the depositor paying out their own withdrawal.
#[test]
fn test_full_demo_flow() {
    let env = with_demo_verifier();
    env.stake_as_leader(100 * ONE_USDC);
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    let note = env.shield(env.usdc, 1_100_000_000, 0);
    post_nav_with(@env, env.guardian, array![note].span());
    assert!(env.vault().is_trading_allowed());

    // 100 tUSDC for tWETH, at least 0.5% under the oracle.
    let min_out: u256 = 33_166_666_666_666_666;
    env.trade(note, 100_000_000, env.weth, min_out, 1, 0, 0);
    let change = HeldNote { token: env.usdc, index: 1, amount: 1_000_000_000 };
    env.unshield(JOINT, change, 300_000_000, 2);
    assert_eq!(env.balance_of(env.usdc, env.vault), 300 * ONE_USDC);

    let shares = env.shares().balance_of(alice()) / 5;
    let id = env.request_as(alice(), shares);
    env.warp(3_600);
    post_nav_with(
        @env,
        env.guardian,
        array![
            HeldNote { token: env.usdc, index: 2, amount: 0 },
            HeldNote { token: env.weth, index: 0, amount: 0 },
        ]
            .span(),
    );
    let cp = env.nav().latest_checkpoint();
    assert!(cp.nav > 1_090 * ONE_USDC);

    // Alice pays herself, from the vault's public tUSDC, at the new NAV.
    let exit_fee = math::bps_of_up(shares, env.vault().fee_config().exit_fee_bps);
    let owed = math::shares_to_assets(shares - exit_fee, cp.nav, cp.total_supply);
    let pay = owed + owed / 1_000 + 1;
    let before = env.balance_of(env.usdc, alice());
    start_cheat_caller_address(env.vault, alice());
    env.ops().fulfill_withdrawal(id, array![TokenAmount { token: env.usdc, amount: pay }].span());
    stop_cheat_caller_address(env.vault);
    assert_eq!(env.balance_of(env.usdc, alice()), before + pay);
    assert_eq!(env.vault().withdrawal(id).status, WithdrawalStatus::Fulfilled);
}
