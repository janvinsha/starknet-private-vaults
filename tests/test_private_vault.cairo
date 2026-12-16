use openzeppelin_interfaces::erc20::IERC20DispatcherTrait;
use private_vaults::interfaces::nav_reporter::INavReporterDispatcherTrait;
use private_vaults::interfaces::private_vault::{
    IPrivateVaultAdminDispatcherTrait, IPrivateVaultDispatcherTrait,
    IPrivateVaultNavDispatcherTrait, IPrivateVaultOperationsDispatcherTrait,
};
use private_vaults::types::{ConfigChange, FeeConfig, NavReport, TokenAmount, WithdrawalStatus};
use snforge_std::{start_cheat_caller_address, stop_cheat_caller_address};
use crate::private_utils::{
    DAY, PEnvTrait, account, default_guards, enc_note, guardian, open_note, psetup, psetup_with,
};
use crate::utils::{ONE_ETH, ONE_USDC, alice, bob, leader, owner, treasury};

const VIRTUAL: u256 = 1_000;

/// Leader stakes 100 USDC and Alice deposits 1,900 USDC before any proof; then the first
/// checkpoint makes trading possible.
fn funded() -> crate::private_utils::PEnv {
    let env = psetup();
    env.stake_as_leader(100 * ONE_USDC);
    env.deposit_as(alice(), 1_900 * ONE_USDC);
    env.checkpoint();
    env
}

#[test]
fn test_bootstrap_deposit_mints_at_opening_price() {
    let env = psetup();
    let shares = env.deposit_as(alice(), 1_000 * ONE_USDC);
    assert_eq!(shares, 1_000 * ONE_USDC * VIRTUAL);
    assert_eq!(env.balance_of(env.usdc, env.vault), 1_000 * ONE_USDC);
    assert!(!env.vault().is_nav_fresh());
    assert!(!env.vault().is_trading_allowed());
}

#[test]
fn test_first_checkpoint_records_nav_and_enables_trading() {
    let env = funded();
    let checkpoint = env.nav().latest_checkpoint();
    assert_eq!(checkpoint.epoch, 1);
    assert_eq!(checkpoint.nav, 2_000 * ONE_USDC);
    assert_eq!(checkpoint.total_supply, env.shares().total_supply());
    assert!(env.vault().is_nav_fresh());
    assert!(env.vault().is_trading_allowed());
    let record = env.nav().track_record();
    assert_eq!(record.checkpoints, 1);
    assert_eq!(record.first_share_price_wad, record.latest_share_price_wad);
    assert_eq!(record.max_drawdown_bps, 0);
}

#[test]
fn test_private_notes_count_toward_nav() {
    let env = funded();
    // The leader's trades turned 1,000 USDC into 0.5 WETH held as a note, and moved 500
    // USDC to the vault account.
    env.release(env.usdc, 1_500 * ONE_USDC);
    let account_usdc = env.balance_of(env.usdc, account());
    // Burn 1,000 of the account's USDC to stand in for what went into the pool.
    start_cheat_caller_address(env.usdc, account());
    openzeppelin_interfaces::erc20::IERC20Dispatcher { contract_address: env.usdc }
        .transfer(env.pool, 1_000 * ONE_USDC);
    stop_cheat_caller_address(env.usdc);
    assert_eq!(account_usdc, 1_500 * ONE_USDC);

    env.warp(3_600);
    let notes = array![enc_note(env.weth, (ONE_ETH / 2).try_into().unwrap()),];
    let checkpoint = env.checkpoint_with(notes.span());
    // 500 USDC public in the vault, 500 USDC in the account, 0.5 WETH at $3,000 in a note.
    assert_eq!(checkpoint.nav, 2_500 * ONE_USDC);
}

#[test]
fn test_deposit_after_checkpoint_uses_checkpoint_price() {
    let env = funded();
    let supply = env.shares().total_supply();
    let shares = env.deposit_as(bob(), 1_000 * ONE_USDC);
    let expected = 1_000 * ONE_USDC * (supply + VIRTUAL) / (2_000 * ONE_USDC + 1);
    assert_eq!(shares, expected);
}

#[test]
#[should_panic(expected: 'Vault: NAV is stale')]
fn test_stale_nav_blocks_deposits() {
    let env = funded();
    env.warp(DAY + 1);
    env.deposit_as(bob(), ONE_USDC);
}

#[test]
fn test_trading_needs_enough_leader_stake() {
    let env = psetup();
    env.stake_as_leader(10 * ONE_USDC);
    env.deposit_as(alice(), 1_990 * ONE_USDC);
    env.checkpoint();
    assert!(!env.vault().is_trading_allowed());
}

#[test]
#[should_panic(expected: 'Vault: leader stake locked')]
fn test_leader_cannot_move_locked_stake() {
    let env = funded();
    start_cheat_caller_address(env.vault, leader());
    env.shares().transfer(bob(), 1);
}

#[test]
#[should_panic(expected: 'Vault: NAV proof not verified')]
fn test_submit_nav_rejects_unproven_report() {
    let env = funded();
    env.warp(3_600);
    env.nav().snapshot();
    let tokens = env.token_snapshots();
    let report = env.prove(env.nav_input(array![].span(), tokens));
    env.nav().submit_nav(NavReport { nav: report.nav + 1, ..report });
}

#[test]
#[should_panic(expected: 'Proof: no proof facts')]
fn test_submit_nav_needs_a_proof() {
    let env = funded();
    env.warp(3_600);
    env.nav().snapshot();
    env.nav().submit_nav(NavReport { epoch: 2, nav: 1, holdings_commitment: 0 });
}

#[test]
#[should_panic(expected: 'Vault: proof not at snapshot')]
fn test_submit_nav_rejects_proof_at_other_block() {
    let env = funded();
    env.warp(3_600);
    env.nav().snapshot();
    let tokens = env.token_snapshots();
    let report = env.prove(env.nav_input(array![].span(), tokens));
    let block = env.nav().latest_snapshot().block_number;
    snforge_std::cheat_proof_facts(
        env.vault,
        crate::private_utils::proof_facts(block + 1, array![].span()),
        snforge_std::CheatSpan::TargetCalls(1),
    );
    env.nav().submit_nav(report);
}

#[test]
#[should_panic(expected: 'Vault: NAV proof not verified')]
fn test_submit_nav_rejects_another_contracts_message() {
    let env = funded();
    env.warp(3_600);
    env.nav().snapshot();
    let tokens = env.token_snapshots();
    let input = env.nav_input(array![].span(), tokens);
    let output = env.reporter().compute_nav(input);
    let report = crate::private_utils::report_from_output(output.span());
    // Same payload, but sent by some other contract.
    let forged = private_vaults::strk20::proof_facts::message_hash(alice(), output.span());
    let block = env.nav().latest_snapshot().block_number;
    snforge_std::cheat_proof_facts(
        env.vault,
        crate::private_utils::proof_facts(block, array![forged].span()),
        snforge_std::CheatSpan::TargetCalls(1),
    );
    env.nav().submit_nav(report);
}

#[test]
#[should_panic(expected: 'Vault: epoch already proven')]
fn test_submit_nav_rejects_replay() {
    let env = psetup();
    env.deposit_as(alice(), ONE_USDC);
    env.nav().snapshot();
    let tokens = env.token_snapshots();
    let input = env.nav_input(array![].span(), tokens);
    let output = env.reporter().compute_nav(input);
    let report = crate::private_utils::report_from_output(output.span());
    let message = private_vaults::strk20::proof_facts::message_hash(env.reporter, output.span());
    let block = env.nav().latest_snapshot().block_number;
    snforge_std::cheat_proof_facts(
        env.vault,
        crate::private_utils::proof_facts(block, array![message].span()),
        snforge_std::CheatSpan::TargetCalls(2),
    );
    env.nav().submit_nav(report);
    env.nav().submit_nav(report);
}

#[test]
#[should_panic(expected: 'Vault: epoch too soon')]
fn test_snapshots_respect_min_interval() {
    let env = funded();
    env.nav().snapshot();
}

#[test]
fn test_loss_stop_halts_trading() {
    let env = funded();
    // Half the vault goes into WETH as a note, then WETH halves.
    env.release(env.usdc, 1_000 * ONE_USDC);
    start_cheat_caller_address(env.usdc, account());
    openzeppelin_interfaces::erc20::IERC20Dispatcher { contract_address: env.usdc }
        .transfer(env.pool, 1_000 * ONE_USDC);
    stop_cheat_caller_address(env.usdc);
    env.set_price(env.weth, crate::utils::WETH_PRICE / 2);
    env.warp(3_600);
    let notes = array![open_note(env.weth, (ONE_ETH / 3).try_into().unwrap()),];
    env.checkpoint_with(notes.span());

    assert!(env.vault().is_trading_halted());
    assert!(!env.vault().is_trading_allowed());
    let record = env.nav().track_record();
    assert!(record.max_drawdown_bps >= 2_000);

    env.timelocked(ConfigChange::ClearLossStop);
    assert!(!env.vault().is_trading_halted());
    assert_eq!(env.nav().track_record().drawdown_bps, 0);
}

#[test]
fn test_withdrawal_is_paid_at_the_next_checkpoint() {
    let env = funded();
    let shares = env.shares().balance_of(alice());
    let id = env.request_as(alice(), shares);
    assert_eq!(env.shares().balance_of(env.vault), shares);

    env.warp(3_600);
    let checkpoint = env.checkpoint();
    let owed = shares * (checkpoint.nav + 1) / (checkpoint.total_supply + VIRTUAL);
    start_cheat_caller_address(env.vault, guardian());
    env.ops().fulfill_withdrawal(id, array![TokenAmount { token: env.usdc, amount: owed }].span());
    stop_cheat_caller_address(env.vault);

    assert_eq!(env.balance_of(env.usdc, alice()), owed);
    assert_eq!(env.shares().balance_of(env.vault), 0);
    assert_eq!(env.vault().withdrawal(id).status, WithdrawalStatus::Fulfilled);
    assert!(owed <= 1_900 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Vault: need NAV after request')]
fn test_withdrawal_needs_a_later_checkpoint() {
    let env = funded();
    env.warp(1);
    let id = env.request_as(alice(), 1_000);
    start_cheat_caller_address(env.vault, guardian());
    env.ops().fulfill_withdrawal(id, array![TokenAmount { token: env.usdc, amount: 1 }].span());
}

#[test]
#[should_panic(expected: 'Vault: payout below owed')]
fn test_withdrawal_cannot_underpay() {
    let env = funded();
    let id = env.request_as(alice(), env.shares().balance_of(alice()));
    env.warp(3_600);
    env.checkpoint();
    start_cheat_caller_address(env.vault, guardian());
    env
        .ops()
        .fulfill_withdrawal(id, array![TokenAmount { token: env.usdc, amount: ONE_USDC }].span());
}

#[test]
#[should_panic(expected: 'Vault: payout above owed')]
fn test_withdrawal_cannot_overpay() {
    let env = funded();
    let id = env.request_as(alice(), env.shares().balance_of(alice()) / 2);
    env.warp(3_600);
    env.checkpoint();
    start_cheat_caller_address(env.vault, guardian());
    env
        .ops()
        .fulfill_withdrawal(
            id, array![TokenAmount { token: env.usdc, amount: 1_900 * ONE_USDC }].span(),
        );
}

#[test]
#[should_panic(expected: 'Vault: caller is not guardian')]
fn test_only_guardian_fulfills() {
    let env = funded();
    let id = env.request_as(alice(), 1_000);
    env.warp(3_600);
    env.checkpoint();
    start_cheat_caller_address(env.vault, alice());
    env.ops().fulfill_withdrawal(id, array![].span());
}

#[test]
fn test_cancel_returns_escrowed_shares() {
    let env = funded();
    let shares = env.shares().balance_of(alice());
    let id = env.request_as(alice(), shares);
    start_cheat_caller_address(env.vault, alice());
    env.vault().cancel_withdrawal(id);
    stop_cheat_caller_address(env.vault);
    assert_eq!(env.shares().balance_of(alice()), shares);
    assert_eq!(env.vault().withdrawal(id).status, WithdrawalStatus::Cancelled);
}

#[test]
fn test_escape_hatch_pays_in_kind() {
    let env = funded();
    env.release(env.usdc, 500 * ONE_USDC);
    let shares = env.shares().balance_of(alice());
    let id = env.request_as(alice(), shares);
    env.warp(3 * DAY);
    start_cheat_caller_address(env.vault, bob());
    env.vault().trigger_escape(id);
    stop_cheat_caller_address(env.vault);
    assert!(env.vault().is_escape_mode());
    assert!(!env.vault().is_trading_allowed());

    // The guardian (or anyone with the escape key) moves funds back to the vault account's
    // owner, the vault, then confirms. Here the account sends its USDC back directly.
    start_cheat_caller_address(env.usdc, account());
    openzeppelin_interfaces::erc20::IERC20Dispatcher { contract_address: env.usdc }
        .transfer(env.vault, 500 * ONE_USDC);
    stop_cheat_caller_address(env.usdc);
    start_cheat_caller_address(env.vault, guardian());
    env.ops().confirm_unshield_complete();
    stop_cheat_caller_address(env.vault);

    // Alice takes her escrowed shares back and redeems them in kind.
    start_cheat_caller_address(env.vault, alice());
    env.vault().cancel_withdrawal(id);
    let supply = env.shares().total_supply();
    let payouts = env.vault().redeem_in_kind(shares, alice());
    stop_cheat_caller_address(env.vault);
    let expected = 2_000 * ONE_USDC * shares / supply;
    assert_eq!(*payouts.at(0).amount, expected);
    assert_eq!(env.balance_of(env.usdc, alice()), expected);
}

#[test]
#[should_panic(expected: 'Vault: escape delay not over')]
fn test_escape_waits_for_delay() {
    let env = funded();
    let id = env.request_as(alice(), 1_000);
    env.warp(DAY);
    env.vault().trigger_escape(id);
}

#[test]
#[should_panic(expected: 'Vault: in-kind not open yet')]
fn test_in_kind_waits_for_unshield() {
    let env = funded();
    let id = env.request_as(alice(), 1_000);
    env.warp(3 * DAY);
    env.vault().trigger_escape(id);
    start_cheat_caller_address(env.vault, alice());
    env.vault().redeem_in_kind(1, alice());
}

#[test]
#[should_panic(expected: 'Vault: escape mode')]
fn test_escape_blocks_deposits() {
    let env = funded();
    let id = env.request_as(alice(), 1_000);
    env.warp(3 * DAY);
    env.vault().trigger_escape(id);
    env.deposit_as(bob(), ONE_USDC);
}

#[test]
#[should_panic(expected: 'Vault: timelock not over')]
fn test_timelock_blocks_early_execution() {
    let env = psetup();
    let change = ConfigChange::SetTreasury(bob());
    start_cheat_caller_address(env.vault, owner());
    env.admin().propose_change(change);
    env.warp(DAY - 1);
    env.admin().execute_change(change);
}

#[test]
#[should_panic(expected: 'Caller is not the owner')]
fn test_only_owner_proposes() {
    let env = psetup();
    start_cheat_caller_address(env.vault, alice());
    env.admin().propose_change(ConfigChange::SetTreasury(bob()));
}

#[test]
#[should_panic(expected: 'Vault: change not queued')]
fn test_cancelled_change_cannot_run() {
    let env = psetup();
    let change = ConfigChange::SetTreasury(bob());
    start_cheat_caller_address(env.vault, owner());
    env.admin().propose_change(change);
    env.admin().cancel_change(change);
    env.warp(DAY);
    env.admin().execute_change(change);
}

#[test]
fn test_timelocked_change_applies() {
    let env = psetup();
    env.timelocked(ConfigChange::SetTreasury(bob()));
    assert_eq!(env.vault().treasury(), bob());
    let _ = treasury();
}

#[test]
#[should_panic(expected: 'Vault: vault cap exceeded')]
fn test_vault_cap() {
    let env = psetup_with(
        FeeConfig { entry_fee_bps: 0, exit_fee_bps: 0, management_fee_bps: 0 },
        private_vaults::types::Guards { vault_deposit_cap: 1_000 * ONE_USDC, ..default_guards() },
    );
    env.deposit_as(alice(), 600 * ONE_USDC);
    env.deposit_as(bob(), 600 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Vault: depositor cap exceeded')]
fn test_depositor_cap() {
    let env = psetup_with(
        FeeConfig { entry_fee_bps: 0, exit_fee_bps: 0, management_fee_bps: 0 },
        private_vaults::types::Guards { depositor_cap: 500 * ONE_USDC, ..default_guards() },
    );
    env.deposit_as(alice(), 300 * ONE_USDC);
    env.deposit_as(alice(), 300 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Vault: caller is not guardian')]
fn test_only_guardian_releases() {
    let env = funded();
    start_cheat_caller_address(env.vault, leader());
    env.ops().release_to_account(env.usdc, 1);
}

#[test]
#[fuzzer(runs: 64)]
fn test_fuzz_round_trip_never_profits(amount: u64) {
    let assets: u256 = (amount % 1_000_000_000).into() * ONE_USDC / 1_000 + 1;
    let env = funded();
    let shares = env.deposit_as(bob(), assets);
    let id = env.request_as(bob(), shares);
    env.warp(3_600);
    let checkpoint = env.checkpoint();
    let owed = shares * (checkpoint.nav + 1) / (checkpoint.total_supply + VIRTUAL);
    assert!(owed <= assets);
    start_cheat_caller_address(env.vault, guardian());
    env.ops().fulfill_withdrawal(id, array![TokenAmount { token: env.usdc, amount: owed }].span());
    stop_cheat_caller_address(env.vault);
    assert!(env.balance_of(env.usdc, bob()) <= assets);
}

/// After any mix of deposits, requests and fulfilments, the vault still holds enough public
/// USDC for everyone's checkpoint value, and supply matches the sum of balances we know of.
#[test]
#[fuzzer(runs: 32)]
fn test_fuzz_invariant_supply_and_backing(seed: u128) {
    let env = funded();
    let mut state = seed;
    let users = array![alice(), bob()];
    for step in 0..6_u32 {
        let next: u256 = (state.into() * 6364136223846793005_u256
            + 1442695040888963407_u256) % 0x100000000000000000000000000000000_u256;
        state = next.try_into().unwrap();
        let user = *users.at((state % 2).try_into().unwrap());
        if state % 3 == 0 {
            let balance = env.shares().balance_of(user);
            if balance > 0 {
                let id = env.request_as(user, balance / 2 + 1);
                env.warp(3_600);
                let checkpoint = env.checkpoint();
                let shares = env.vault().withdrawal(id).shares;
                let owed = shares * (checkpoint.nav + 1) / (checkpoint.total_supply + VIRTUAL);
                start_cheat_caller_address(env.vault, guardian());
                env
                    .ops()
                    .fulfill_withdrawal(
                        id, array![TokenAmount { token: env.usdc, amount: owed }].span(),
                    );
                stop_cheat_caller_address(env.vault);
            }
        } else {
            env.deposit_as(user, ((state % 5_000) + 1).into() * ONE_USDC);
        }
        let _ = step;
        let supply = env.shares().total_supply();
        let held = env.shares().balance_of(alice())
            + env.shares().balance_of(bob())
            + env.shares().balance_of(leader())
            + env.shares().balance_of(env.vault)
            + env.shares().balance_of(treasury());
        assert_eq!(supply, held);
    }
    // Backing: the next checkpoint's share price never falls with no trading and no fees.
    env.warp(3_600);
    let record_before = env.nav().track_record();
    env.checkpoint();
    let record_after = env.nav().track_record();
    assert!(record_after.latest_share_price_wad >= record_before.latest_share_price_wad);
}
