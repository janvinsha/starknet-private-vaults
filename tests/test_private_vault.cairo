//! Shares, NAV, withdrawals and the escape hatch.

use openzeppelin_interfaces::erc20::IERC20DispatcherTrait;
use private_vaults::interfaces::factory::IVaultFactoryDispatcherTrait;
use private_vaults::interfaces::private_vault::{
    IPrivateVaultDispatcherTrait, IPrivateVaultNavDispatcherTrait,
    IPrivateVaultOperationsDispatcherTrait,
};
use private_vaults::private_vault::PrivateVault::{GUARDIAN_ALONE, LEADER_ALONE};
use private_vaults::types::{FeeConfig, NavReport, TokenAmount, WithdrawalStatus};
use snforge_std::{start_cheat_caller_address, stop_cheat_caller_address};
use starknet::ContractAddress;
use crate::utils::{
    DAY, EnvTrait, ONE_USDC, alice, bob, default_guards, no_fees, setup, setup_with, stranger,
};

fn pay(env: @crate::utils::Env, request_id: u64, token: ContractAddress, amount: u256) {
    start_cheat_caller_address(*env.vault, *env.guardian);
    env.ops().fulfill_withdrawal(request_id, array![TokenAmount { token, amount }].span());
    stop_cheat_caller_address(*env.vault);
}

#[test]
fn test_created_by_factory_with_its_config() {
    let env = setup();
    let vault = env.vault();
    assert_eq!(vault.leader(), env.leader);
    assert_eq!(vault.guardian(), env.guardian);
    assert_eq!(vault.asset(), env.usdc);
    assert_eq!(vault.tracked_tokens(), array![env.usdc, env.weth, env.strk]);
    assert_eq!(vault.routers(), array![env.dex]);
    assert_eq!(vault.infrastructure(), (env.pool, env.anonymizer, env.guard, env.reporter));
    assert_eq!(env.factory().vaults_of(env.leader), array![env.vault]);
    assert!(env.factory().is_vault(env.vault));
    // The vault approved the pool to pull what it shields.
    assert_eq!(
        openzeppelin_interfaces::erc20::IERC20Dispatcher { contract_address: env.weth }
            .allowance(env.vault, env.pool),
        core::num::traits::Bounded::MAX,
    );
}

#[test]
fn test_early_depositors_get_the_same_price() {
    let env = setup();
    let leader_shares = env.stake_as_leader(1_000 * ONE_USDC);
    let alice_shares = env.deposit_as(alice(), 9_000 * ONE_USDC);
    let bob_shares = env.deposit_as(bob(), 1_000 * ONE_USDC);
    assert_eq!(alice_shares, 9 * leader_shares);
    assert_eq!(bob_shares, leader_shares);
    assert_eq!(env.vault().leader_locked_shares(), leader_shares);
}

#[test]
fn test_entry_fee_goes_to_leader() {
    let env = setup_with(
        FeeConfig { entry_fee_bps: 100, exit_fee_bps: 0, management_fee_bps: 0 }, default_guards(),
    );
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    assert_eq!(env.balance_of(env.usdc, env.leader), 10 * ONE_USDC);
    assert_eq!(env.balance_of(env.usdc, env.vault), 990 * ONE_USDC);
}

#[test]
fn test_management_fee_mints_to_leader() {
    let env = setup_with(
        FeeConfig { entry_fee_bps: 0, exit_fee_bps: 0, management_fee_bps: 200 }, default_guards(),
    );
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.warp(365 * DAY);
    let minted = env.vault().accrue_management_fee();
    assert_eq!(minted, shares * 2 / 100);
    assert_eq!(env.shares().balance_of(env.leader), minted);
}

#[test]
#[should_panic(expected: 'Vault: caller is not leader')]
fn test_only_leader_stakes() {
    let env = setup();
    env.mint(env.usdc, alice(), ONE_USDC);
    start_cheat_caller_address(env.vault, alice());
    env.vault().deposit_leader_stake(ONE_USDC, 0);
}

#[test]
#[should_panic(expected: 'Vault: leader stake locked')]
fn test_leader_stake_is_locked() {
    let env = setup();
    let shares = env.stake_as_leader(1_000 * ONE_USDC);
    start_cheat_caller_address(env.vault, env.leader);
    env.shares().transfer(alice(), shares);
}

#[test]
fn test_nav_proof_sets_checkpoint_and_track_record() {
    let env = setup();
    env.stake_as_leader(1_000 * ONE_USDC);
    env.deposit_as(alice(), 9_000 * ONE_USDC);
    env.register();
    let note = env.shield(env.usdc, 6_000_000_000, 0);
    let checkpoint = env.checkpoint_with(array![note].span());
    assert_eq!(checkpoint.epoch, 1);
    assert_eq!(checkpoint.nav, 10_000 * ONE_USDC);
    assert_eq!(env.vault().total_assets(), 10_000 * ONE_USDC);
    let record = env.nav().track_record();
    assert_eq!(record.checkpoints, 1);
    assert_eq!(record.drawdown_bps, 0);
    assert!(env.vault().is_trading_allowed());
}

#[test]
#[should_panic(expected: 'Vault: NAV proof not verified')]
fn test_nav_proof_must_match_report() {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    env.nav().snapshot();
    let report = env.prove(env.nav_input(array![].span()));
    env.nav().submit_nav(NavReport { nav: report.nav + 1, ..report });
}

#[test]
#[should_panic(expected: 'Proof: no proof facts')]
fn test_nav_needs_a_proof() {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.nav().snapshot();
    env.nav().submit_nav(NavReport { epoch: 1, nav: 1_000 * ONE_USDC, holdings_commitment: 0 });
}

#[test]
#[should_panic(expected: 'Vault: epoch already proven')]
fn test_epoch_proven_once() {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    env.nav().snapshot();
    let input = env.nav_input(array![].span());
    let report = env.prove(input);
    env.nav().submit_nav(report);
    env.prove(env.nav_input(array![].span()));
    env.nav().submit_nav(report);
}

#[test]
#[should_panic(expected: 'Vault: epoch too soon')]
fn test_snapshot_waits_for_interval() {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    env.checkpoint_with(array![].span());
    env.nav().snapshot();
}

#[test]
#[should_panic(expected: 'Vault: NAV is stale')]
fn test_deposits_need_fresh_nav() {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    env.checkpoint_with(array![].span());
    env.warp(DAY + 1);
    env.deposit_as(bob(), ONE_USDC);
}

#[test]
fn test_deposit_after_gain_buys_fewer_shares() {
    let env = setup();
    let first = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    env.checkpoint_with(array![].span());
    // The vault doubles: 1,000 USDC of WETH lands in its public balance.
    env.mint(env.usdc, env.vault, 1_000 * ONE_USDC);
    env.warp(3_600);
    env.checkpoint_with(array![].span());
    let second = env.deposit_as(bob(), 1_000 * ONE_USDC);
    assert!(second < first / 2 + 1_000);
    assert!(second > first / 2 - 1_000);
}

#[test]
#[should_panic(expected: 'Vault: vault cap exceeded')]
fn test_vault_cap() {
    let mut guards = default_guards();
    guards.vault_deposit_cap = 1_500 * ONE_USDC;
    let env = setup_with(no_fees(), guards);
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.deposit_as(bob(), 600 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Vault: depositor cap exceeded')]
fn test_depositor_cap() {
    let mut guards = default_guards();
    guards.depositor_cap = 500 * ONE_USDC;
    let env = setup_with(no_fees(), guards);
    env.deposit_as(alice(), 300 * ONE_USDC);
    env.deposit_as(alice(), 300 * ONE_USDC);
}

/// Alice asks out, the vault unshields with one signer, proves NAV after the request, and the
/// guardian pays her.
#[test]
fn test_withdrawal_paid_after_unshield_and_new_nav() {
    let env = setup();
    env.stake_as_leader(1_000 * ONE_USDC);
    let shares = env.deposit_as(alice(), 9_000 * ONE_USDC);
    env.register();
    let note = env.shield(env.usdc, 10_000_000_000, 0);
    env.checkpoint_with(array![note].span());

    env.warp(3_600);
    let id = env.request_as(alice(), shares);
    assert_eq!(env.shares().balance_of(alice()), 0);
    // The guardian alone can bring 9,000 back to the vault's public balance.
    env.unshield(GUARDIAN_ALONE, note, 9_000_000_000, 1);
    let change = crate::utils::HeldNote { token: env.usdc, index: 1, amount: 1_000_000_000 };
    env.checkpoint_with(array![change].span());

    let owed = env.vault().preview_withdrawal(shares);
    pay(@env, id, env.usdc, owed);
    assert_eq!(env.balance_of(env.usdc, alice()), owed);
    assert_eq!(env.vault().withdrawal(id).status, WithdrawalStatus::Fulfilled);
    assert!(owed > 8_999 * ONE_USDC);
}

#[test]
fn test_withdrawal_can_be_paid_in_other_tokens() {
    let env = setup();
    let shares = env.deposit_as(alice(), 3_000 * ONE_USDC);
    env.register();
    env.checkpoint_with(array![].span());
    env.warp(3_600);
    // The vault happens to hold one WETH publicly (worth 3,000 USDC), so Alice's 3,000 USDC is now
    // worth 6,000 USDC and half her shares are worth one WETH.
    env.mint(env.weth, env.vault, crate::utils::ONE_ETH);
    let id = env.request_as(alice(), shares / 2);
    env.checkpoint_with(array![].span());
    let owed = env.vault().preview_withdrawal(shares / 2);
    let in_weth = owed * crate::utils::ONE_ETH / (3_000 * ONE_USDC) + 1;
    pay(@env, id, env.weth, in_weth);
    assert_eq!(env.balance_of(env.weth, alice()), in_weth);
}

#[test]
#[should_panic(expected: 'Vault: need NAV after request')]
fn test_withdrawal_needs_nav_after_request() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    env.checkpoint_with(array![].span());
    env.warp(60);
    let id = env.request_as(alice(), shares);
    pay(@env, id, env.usdc, 1_000 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Vault: payout below owed')]
fn test_withdrawal_underpaid() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    let id = env.request_as(alice(), shares);
    env.checkpoint_with(array![].span());
    pay(@env, id, env.usdc, 900 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Vault: payout above owed')]
fn test_withdrawal_overpaid() {
    let env = setup();
    env.deposit_as(bob(), 1_000 * ONE_USDC);
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    let id = env.request_as(alice(), shares);
    env.checkpoint_with(array![].span());
    pay(@env, id, env.usdc, 1_100 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Vault: caller cannot pay')]
fn test_stranger_cannot_pay() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    let id = env.request_as(alice(), shares);
    env.checkpoint_with(array![].span());
    start_cheat_caller_address(env.vault, stranger());
    env
        .ops()
        .fulfill_withdrawal(
            id, array![TokenAmount { token: env.usdc, amount: 1_000 * ONE_USDC }].span(),
        );
}

fn pay_as(
    env: @crate::utils::Env,
    who: ContractAddress,
    request_id: u64,
    token: ContractAddress,
    amount: u256,
) {
    start_cheat_caller_address(*env.vault, who);
    env.ops().fulfill_withdrawal(request_id, array![TokenAmount { token, amount }].span());
    stop_cheat_caller_address(*env.vault);
}

/// Nobody has to wait for a service: Alice pays out her own request once a NAV is proven.
#[test]
fn test_depositor_pays_own_withdrawal() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    let id = env.request_as(alice(), shares);
    env.checkpoint_with(array![].span());
    let owed = env.vault().preview_withdrawal(shares);
    pay_as(@env, alice(), id, env.usdc, owed);
    assert_eq!(env.balance_of(env.usdc, alice()), owed);
    assert_eq!(env.vault().withdrawal(id).status, WithdrawalStatus::Fulfilled);
}

#[test]
fn test_leader_can_pay_a_withdrawal() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    let id = env.request_as(alice(), shares);
    env.checkpoint_with(array![].span());
    let owed = env.vault().preview_withdrawal(shares);
    pay_as(@env, env.leader, id, env.usdc, owed);
    assert_eq!(env.balance_of(env.usdc, alice()), owed);
}

/// Before the first proven NAV nothing can have been traded, so a depositor can leave at the
/// opening price, and later deposits and withdrawals stay fairly priced.
#[test]
fn test_withdrawal_before_first_proof_at_opening_price() {
    let env = setup_with(
        FeeConfig { entry_fee_bps: 0, exit_fee_bps: 100, management_fee_bps: 0 }, default_guards(),
    );
    let bob_shares = env.deposit_as(bob(), 1_000 * ONE_USDC);
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    let id = env.request_as(alice(), shares);
    let owed = env.vault().preview_withdrawal(shares);
    // 1% exit fee in shares, so she gets 990 USDC, give or take rounding down.
    assert!(owed <= 990 * ONE_USDC && owed > 989 * ONE_USDC);
    pay_as(@env, alice(), id, env.usdc, owed);
    assert_eq!(env.balance_of(env.usdc, alice()), owed);

    // Bob's shares are still worth his 1,000, and a new depositor pays the same opening price.
    assert!(env.vault().preview_withdrawal(bob_shares) >= 989 * ONE_USDC);
    let stranger_shares = env.deposit_as(stranger(), 1_000 * ONE_USDC);
    assert!(stranger_shares <= bob_shares + bob_shares / 1_000);
    assert!(stranger_shares >= bob_shares - bob_shares / 1_000);
}

#[test]
#[should_panic(expected: 'Vault: payout above owed')]
fn test_opening_price_withdrawal_cannot_take_more() {
    let env = setup();
    env.deposit_as(bob(), 1_000 * ONE_USDC);
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    let id = env.request_as(alice(), shares);
    pay_as(@env, alice(), id, env.usdc, 1_100 * ONE_USDC);
}

#[test]
fn test_exit_fee_goes_to_leader() {
    let env = setup_with(
        FeeConfig { entry_fee_bps: 0, exit_fee_bps: 100, management_fee_bps: 0 }, default_guards(),
    );
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    let id = env.request_as(alice(), shares);
    env.checkpoint_with(array![].span());
    let owed = env.vault().preview_withdrawal(shares);
    pay(@env, id, env.usdc, owed);
    assert_eq!(env.shares().balance_of(env.leader), shares / 100);
}

#[test]
fn test_cancel_returns_shares() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    let id = env.request_as(alice(), shares);
    start_cheat_caller_address(env.vault, alice());
    env.vault().cancel_withdrawal(id);
    stop_cheat_caller_address(env.vault);
    assert_eq!(env.shares().balance_of(alice()), shares);
    assert_eq!(env.vault().withdrawal(id).status, WithdrawalStatus::Cancelled);
}

#[test]
#[should_panic(expected: 'Vault: escape delay not over')]
fn test_escape_waits_for_delay() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    let id = env.request_as(alice(), shares);
    env.warp(3 * DAY - 1);
    env.vault().trigger_escape(id);
}

/// Nobody serves Alice. After the delay anyone opens escape mode, either signer alone brings the
/// notes back, and every holder redeems their slice of the public balances.
#[test]
fn test_escape_hatch_pays_in_kind() {
    let env = setup();
    env.stake_as_leader(1_000 * ONE_USDC);
    let shares = env.deposit_as(alice(), 9_000 * ONE_USDC);
    env.register();
    let note = env.shield(env.usdc, 10_000_000_000, 0);
    let id = env.request_as(alice(), shares);
    env.warp(3 * DAY);
    start_cheat_caller_address(env.vault, stranger());
    env.vault().trigger_escape(id);
    stop_cheat_caller_address(env.vault);
    assert!(env.vault().is_escape_mode());

    // The leader alone unshields everything. Shielding again is refused in escape mode.
    env.unshield(LEADER_ALONE, note, 10_000_000_000, 1);
    start_cheat_caller_address(env.vault, env.guardian);
    env.ops().confirm_unshield_complete();
    stop_cheat_caller_address(env.vault);

    // Alice's request is still pending; she cancels it and redeems in kind.
    start_cheat_caller_address(env.vault, alice());
    env.vault().cancel_withdrawal(id);
    env.vault().redeem_in_kind(shares, alice());
    stop_cheat_caller_address(env.vault);
    // Her share of the vault's USDC, rounded down by at most a few base units, never up.
    let received = env.balance_of(env.usdc, alice());
    assert!(received <= 9_000 * ONE_USDC && received + 10 >= 9_000 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Vault: in-kind not open yet')]
fn test_in_kind_waits_for_unshield() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    let id = env.request_as(alice(), shares / 2);
    env.warp(3 * DAY);
    env.vault().trigger_escape(id);
    start_cheat_caller_address(env.vault, alice());
    env.vault().redeem_in_kind(shares / 2, alice());
}

#[test]
fn test_in_kind_opens_after_window() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    let id = env.request_as(alice(), shares / 2);
    env.warp(3 * DAY);
    env.vault().trigger_escape(id);
    env.warp(2 * DAY);
    start_cheat_caller_address(env.vault, alice());
    env.vault().redeem_in_kind(shares / 2, alice());
    assert!(env.balance_of(env.usdc, alice()) > 499 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Policy: no deposit in escape')]
fn test_no_shielding_in_escape() {
    let env = setup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    let id = env.request_as(alice(), shares / 2);
    env.warp(3 * DAY);
    env.vault().trigger_escape(id);
    env.shield(env.usdc, 1_000_000, 0);
}

#[test]
fn test_loss_stop_halts_trading() {
    let env = setup();
    env.stake_as_leader(1_000 * ONE_USDC);
    env.deposit_as(alice(), 2_000 * ONE_USDC);
    // The vault also holds one WETH publicly: NAV 6,000.
    env.mint(env.weth, env.vault, crate::utils::ONE_ETH);
    env.register();
    env.checkpoint_with(array![].span());
    assert!(env.vault().is_trading_allowed());
    // ETH halves: NAV 4,500, 25% under the high-water mark, past the 20% loss stop.
    env.warp(3_600);
    env.set_eth_price(150_000_000_000);
    env.checkpoint_with(array![].span());
    let record = env.nav().track_record();
    // A quarter off the peak share price, give or take a basis point of share-price rounding.
    assert!(record.drawdown_bps >= 2_499 && record.drawdown_bps <= 2_500);
    assert_eq!(record.max_drawdown_bps, record.drawdown_bps);
    assert!(env.vault().is_trading_halted());
    assert!(!env.vault().is_trading_allowed());
}

#[test]
fn test_trading_needs_leader_stake() {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    env.checkpoint_with(array![].span());
    assert!(!env.vault().is_trading_allowed());
}
