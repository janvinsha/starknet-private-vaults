//! Trades through fresh shadow accounts, back into the vault's own notes.

use private_vaults::interfaces::private_vault::IPrivateVaultDispatcherTrait;
use private_vaults::mocks::dex::{IMockDexDispatcher, IMockDexDispatcherTrait};
use private_vaults::private_vault::PrivateVault::JOINT;
use private_vaults::strk20::actions::identity_key;
use private_vaults::strk20::shadow::{
    CollectPolicy, IShadowAccountAnonymizerDispatcher, IShadowAccountAnonymizerDispatcherTrait,
    OpenNote, partial_commitment,
};
use starknet::account::Call;
use crate::utils::{DAPP, EnvTrait, HeldNote, ONE_USDC, POOL_KEY, alice, setup, stranger};

const SELL: u128 = 3_000_000_000; // 3,000 USDC, worth one WETH.
const MIN_OUT: u256 = 995_000_000_000_000_000; // 0.995 WETH, 0.5% under Pragma.
const DEX_OUT: u256 = 997_000_000_000_000_000; // The DEX pays Pragma less 0.3%.

fn change() -> HeldNote {
    HeldNote { token: 0.try_into().unwrap(), index: 1, amount: 7_000_000_000 }
}

#[test]
fn test_trade_lands_in_an_open_note_of_the_vault() {
    let env = setup();
    let note = env.ready_to_trade();
    let shadow = env.shadow(0);
    let public_before = env.balance_of(env.usdc, env.vault);

    env.trade(note, SELL, env.weth, MIN_OUT, 1, 0, 0);

    // The shadow account sold everything and kept nothing; the vault's public balance never
    // moved, so nothing on chain ties the trade to the vault.
    assert_eq!(env.balance_of(env.usdc, shadow), 0);
    assert_eq!(env.balance_of(env.weth, shadow), 0);
    assert_eq!(env.balance_of(env.usdc, env.vault), public_before);
    assert_eq!(env.balance_of(env.weth, env.vault), 0);
    assert_eq!(env.balance_of(env.weth, env.pool), DEX_OUT);
    let partial = partial_commitment(identity_key(env.vault, POOL_KEY, env.anonymizer), DAPP);
    let info = *IShadowAccountAnonymizerDispatcher { contract_address: env.anonymizer }
        .get_shadow_accounts(partial, 0, 1, false)
        .at(0);
    assert!(info.is_deployed);

    // The NAV proof counts the change note and the open note.
    env.warp(3_600);
    let checkpoint = env
        .checkpoint_with(
            array![
                HeldNote { token: env.usdc, ..change() },
                HeldNote { token: env.weth, index: 0, amount: 0 },
            ]
                .span(),
        );
    let expected = 7_000 * ONE_USDC + env.vault().quote(env.weth, DEX_OUT);
    assert_eq!(checkpoint.nav, expected);
}

#[test]
fn test_round_trip_through_two_shadows() {
    let env = setup();
    let note = env.ready_to_trade();
    env.trade(note, SELL, env.weth, MIN_OUT, 1, 0, 0);
    env.warp(3_600);
    env
        .checkpoint_with(
            array![
                HeldNote { token: env.usdc, ..change() },
                HeldNote { token: env.weth, index: 0, amount: 0 }
            ]
                .span(),
        );

    // Sell all the WETH back, from the open note, through the next shadow.
    let weth_note = HeldNote { token: env.weth, index: 0, amount: DEX_OUT.try_into().unwrap() };
    let back = 2_980 * ONE_USDC; // Pragma less 0.5%, on 0.997 WETH ≈ 2,991.
    env.trade(weth_note, weth_note.amount, env.usdc, back, 0, 2, 1);
    let usdc_out = HeldNote { token: env.usdc, index: 2, amount: 0 };
    env.warp(3_600);
    let checkpoint = env
        .checkpoint_with(array![HeldNote { token: env.usdc, ..change() }, usdc_out].span());
    assert!(checkpoint.nav > 9_970 * ONE_USDC);
    assert!(checkpoint.nav < 10_000 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Policy: shadow not fresh')]
fn test_shadow_is_used_once() {
    let env = setup();
    let note = env.ready_to_trade();
    env.trade(note, SELL, env.weth, MIN_OUT, 1, 0, 0);
    let change = HeldNote { token: env.usdc, ..change() };
    env.trade(change, SELL, env.weth, MIN_OUT, 2, 1, 0);
}

#[test]
#[should_panic(expected: 'Policy: shadow not fresh')]
fn test_proceeds_must_go_to_the_shadow() {
    let env = setup();
    let note = env.ready_to_trade();
    let calls = env.swap_calls(env.usdc, env.weth, SELL.into(), MIN_OUT);
    let actions = env
        .trade_actions_with(
            note,
            SELL,
            env.weth,
            1,
            0,
            0,
            stranger(),
            calls,
            array![env.open_note(env.weth, 0)].span(),
        );
    env.run(JOINT, actions.span());
}

#[test]
#[should_panic(expected: 'Policy: min out too low')]
fn test_min_out_within_slippage_of_pragma() {
    let env = setup();
    let note = env.ready_to_trade();
    env.trade(note, SELL, env.weth, 980_000_000_000_000_000, 1, 0, 0);
}

#[test]
#[should_panic(expected: 'Policy: trade too big')]
fn test_trade_size_limit() {
    let env = setup();
    let note = env.ready_to_trade();
    env.trade(note, 6_000_000_000, env.weth, 2 * MIN_OUT, 1, 0, 0);
}

#[test]
#[should_panic(expected: 'Policy: trading not allowed')]
fn test_no_trading_without_leader_stake() {
    let env = setup();
    env.deposit_as(alice(), 10_000 * ONE_USDC);
    env.register();
    let note = env.shield(env.usdc, 10_000_000_000, 0);
    env.checkpoint_with(array![note].span());
    env.trade(note, SELL, env.weth, MIN_OUT, 1, 0, 0);
}

#[test]
#[should_panic(expected: 'Policy: trading not allowed')]
fn test_no_trading_on_stale_nav() {
    let env = setup();
    let note = env.ready_to_trade();
    env.warp(crate::utils::DAY + 1);
    env.trade(note, SELL, env.weth, MIN_OUT, 1, 0, 0);
}

#[test]
#[should_panic(expected: 'Policy: call not to router')]
fn test_shadow_runs_only_router_calls() {
    let env = setup();
    let note = env.ready_to_trade();
    let mut calls = env.swap_calls(env.usdc, env.weth, SELL.into(), MIN_OUT);
    let mut transfer = array![stranger().into()];
    let amount: u256 = 1;
    amount.serialize(ref transfer);
    let steal = Call { to: env.usdc, selector: selector!("transfer"), calldata: transfer.span() };
    let calls = array![*calls.at(0), steal, *calls.at(1), *calls.at(2), *calls.at(3)];
    let actions = env
        .trade_actions_with(
            note,
            SELL,
            env.weth,
            1,
            0,
            0,
            env.shadow(0),
            calls,
            array![env.open_note(env.weth, 0)].span(),
        );
    env.run(JOINT, actions.span());
}

#[test]
#[should_panic(expected: 'Policy: call not to router')]
fn test_approvals_only_to_routers() {
    let env = setup();
    let note = env.ready_to_trade();
    let calls = env.swap_calls(env.usdc, env.weth, SELL.into(), MIN_OUT);
    let mut approve = array![stranger().into()];
    let amount: u256 = SELL.into();
    amount.serialize(ref approve);
    let bad = Call { to: env.usdc, selector: selector!("approve"), calldata: approve.span() };
    let calls = array![*calls.at(0), bad, *calls.at(2), *calls.at(3)];
    let actions = env
        .trade_actions_with(
            note,
            SELL,
            env.weth,
            1,
            0,
            0,
            env.shadow(0),
            calls,
            array![env.open_note(env.weth, 0)].span(),
        );
    env.run(JOINT, actions.span());
}

#[test]
#[should_panic(expected: 'Policy: trade guard missing')]
fn test_trade_needs_the_guard() {
    let env = setup();
    let note = env.ready_to_trade();
    let calls = env.swap_calls(env.usdc, env.weth, SELL.into(), MIN_OUT);
    let calls = array![*calls.at(1), *calls.at(2), *calls.at(3)];
    let actions = env
        .trade_actions_with(
            note,
            SELL,
            env.weth,
            1,
            0,
            0,
            env.shadow(0),
            calls,
            array![env.open_note(env.weth, 0)].span(),
        );
    env.run(JOINT, actions.span());
}

#[test]
#[should_panic(expected: 'Policy: trade guard missing')]
fn test_guard_must_sell_the_withdrawn_token() {
    let env = setup();
    let note = env.ready_to_trade();
    let calls = env.swap_calls(env.strk, env.weth, SELL.into(), MIN_OUT);
    let actions = env
        .trade_actions_with(
            note,
            SELL,
            env.weth,
            1,
            0,
            0,
            env.shadow(0),
            calls,
            array![env.open_note(env.weth, 0)].span(),
        );
    env.run(JOINT, actions.span());
}

#[test]
#[should_panic(expected: 'Policy: bad open note')]
fn test_proceeds_collected_in_full() {
    let env = setup();
    let note = env.ready_to_trade();
    let calls = env.swap_calls(env.usdc, env.weth, SELL.into(), MIN_OUT);
    let diff = OpenNote { collect_policy: CollectPolicy::Diff, ..env.open_note(env.weth, 0) };
    let actions = env
        .trade_actions_with(
            note, SELL, env.weth, 1, 0, 0, env.shadow(0), calls, array![diff].span(),
        );
    env.run(JOINT, actions.span());
}

#[test]
#[should_panic(expected: 'Policy: bad open note')]
fn test_proceeds_go_to_a_note_made_in_the_same_transaction() {
    let env = setup();
    let note = env.ready_to_trade();
    let calls = env.swap_calls(env.usdc, env.weth, SELL.into(), MIN_OUT);
    let actions = env
        .trade_actions_with(
            note,
            SELL,
            env.weth,
            1,
            0,
            0,
            env.shadow(0),
            calls,
            array![env.open_note(env.weth, 9)].span(),
        );
    env.run(JOINT, actions.span());
}

#[test]
#[should_panic(expected: 'Policy: bad open note')]
fn test_one_open_note_per_trade() {
    let env = setup();
    let note = env.ready_to_trade();
    let calls = env.swap_calls(env.usdc, env.weth, SELL.into(), MIN_OUT);
    let actions = env
        .trade_actions_with(
            note,
            SELL,
            env.weth,
            1,
            0,
            0,
            env.shadow(0),
            calls,
            array![env.open_note(env.weth, 0), env.open_note(env.weth, 0)].span(),
        );
    env.run(JOINT, actions.span());
}

#[test]
#[should_panic(expected: 'Guard: below min out')]
fn test_guard_stops_a_bad_fill() {
    let env = setup();
    let note = env.ready_to_trade();
    IMockDexDispatcher { contract_address: env.dex }.set_haircut_bps(200);
    let mut calls = env.swap_calls(env.usdc, env.weth, SELL.into(), 0);
    let mut end = array![];
    MIN_OUT.serialize(ref end);
    let last = Call { calldata: end.span(), ..*calls.at(3) };
    let calls = array![*calls.at(0), *calls.at(1), *calls.at(2), last];
    let actions = env
        .trade_actions_with(
            note,
            SELL,
            env.weth,
            1,
            0,
            0,
            env.shadow(0),
            calls,
            array![env.open_note(env.weth, 0)].span(),
        );
    env.run(JOINT, actions.span());
}

#[test]
#[should_panic(expected: 'Guard: token in not all sold')]
fn test_guard_wants_everything_sold() {
    let env = setup();
    let note = env.ready_to_trade();
    let half: u256 = (SELL / 2).into();
    let mut calls = env.swap_calls(env.usdc, env.weth, half, MIN_OUT / 2);
    let mut end = array![];
    MIN_OUT.serialize(ref end);
    let last = Call { calldata: end.span(), ..*calls.at(3) };
    let calls = array![*calls.at(0), *calls.at(1), *calls.at(2), last];
    let actions = env
        .trade_actions_with(
            note,
            SELL,
            env.weth,
            1,
            0,
            0,
            env.shadow(0),
            calls,
            array![env.open_note(env.weth, 0)].span(),
        );
    env.run(JOINT, actions.span());
}
