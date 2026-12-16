use openzeppelin_interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use private_vaults::interfaces::anonymizer::{
    AnonymizerLimits, IPrivateSwapAnonymizerAdminDispatcher,
    IPrivateSwapAnonymizerAdminDispatcherTrait, IPrivateSwapAnonymizerDispatcher,
    IPrivateSwapAnonymizerDispatcherTrait,
};
use private_vaults::mocks::erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use private_vaults::mocks::price_oracle::{
    IMockPriceOracleDispatcher, IMockPriceOracleDispatcherTrait,
};
use private_vaults::mocks::privacy_pool::{
    IMockPrivacyPoolDispatcher, IMockPrivacyPoolDispatcherTrait,
};
use private_vaults::mocks::swap_adapter::{
    IMockSwapAdapterDispatcher, IMockSwapAdapterDispatcherTrait,
};
use private_vaults::strk20::hashes::{pack, unpack};
use private_vaults::strk20::objects::{Note, OPEN_NOTE_SALT};
use private_vaults::strk20::pool::{IPrivacyPoolViewsDispatcher, IPrivacyPoolViewsDispatcherTrait};
use snforge_std::start_cheat_caller_address;
use starknet::ContractAddress;
use crate::utils::{
    ADAPTER_LIQUIDITY, ONE_ETH, ONE_USDC, USDC_PRICE, WETH_PRICE, alice, deploy, deploy_token,
    owner,
};

#[derive(Copy, Drop)]
struct AEnv {
    anonymizer: ContractAddress,
    pool: ContractAddress,
    adapter: ContractAddress,
    usdc: ContractAddress,
    weth: ContractAddress,
    strk: ContractAddress,
}

fn limits() -> AnonymizerLimits {
    AnonymizerLimits { max_slippage_bps: 100, max_trade_value: 10_000 * ONE_USDC }
}

fn setup() -> AEnv {
    let usdc = deploy_token("USD Coin", "USDC", 6);
    let weth = deploy_token("Wrapped Ether", "WETH", 18);
    let strk = deploy_token("Starknet Token", "STRK", 18);
    let oracle = deploy("MockPriceOracle", array![]);
    let prices = IMockPriceOracleDispatcher { contract_address: oracle };
    prices.set_price(usdc, USDC_PRICE);
    prices.set_price(weth, WETH_PRICE);
    let adapter = deploy("MockSwapAdapter", array![oracle.into()]);
    for token in array![usdc, weth] {
        IMockERC20Dispatcher { contract_address: token }.mint(adapter, ADAPTER_LIQUIDITY);
    }
    let pool = deploy("MockPrivacyPool", array![]);
    let mut calldata = array![];
    owner().serialize(ref calldata);
    pool.serialize(ref calldata);
    adapter.serialize(ref calldata);
    oracle.serialize(ref calldata);
    usdc.serialize(ref calldata);
    limits().serialize(ref calldata);
    array![usdc, weth].span().serialize(ref calldata);
    let anonymizer = deploy("PrivateSwapAnonymizer", calldata);
    // The pool's own balance stands in for the tokens a private withdrawal releases.
    IMockERC20Dispatcher { contract_address: usdc }.mint(pool, 1_000_000 * ONE_USDC);
    // The vault account creates an empty open note for the swap's output first.
    IMockPrivacyPoolDispatcher { contract_address: pool }
        .write_note('note', Note { packed_value: pack(OPEN_NOTE_SALT, 0), token: weth });
    AEnv { anonymizer, pool, adapter, usdc, weth, strk }
}

fn invoke_calldata(
    token_in: ContractAddress,
    amount_in: u128,
    token_out: ContractAddress,
    min_out: u128,
    note_id: felt252,
) -> Span<felt252> {
    let mut calldata = array![];
    token_in.serialize(ref calldata);
    amount_in.serialize(ref calldata);
    token_out.serialize(ref calldata);
    min_out.serialize(ref calldata);
    note_id.serialize(ref calldata);
    let route: Array<felt252> = array![];
    route.span().serialize(ref calldata);
    calldata.span()
}

/// What the pool holds in open note `note_id`.
fn open_note_balance(env: AEnv, note_id: felt252, token: ContractAddress) -> u256 {
    let note = IPrivacyPoolViewsDispatcher { contract_address: env.pool }.get_note(note_id);
    assert_eq!(note.token, token);
    let (salt, amount) = unpack(note.packed_value);
    assert_eq!(salt, OPEN_NOTE_SALT);
    amount.into()
}

fn swap(env: AEnv, amount_in: u256, min_out: u128) {
    IMockPrivacyPoolDispatcher { contract_address: env.pool }
        .invoke_external(
            env.anonymizer,
            env.usdc,
            amount_in,
            invoke_calldata(env.usdc, amount_in.try_into().unwrap(), env.weth, min_out, 'note'),
        );
}

#[test]
fn test_swap_lands_in_open_note() {
    let env = setup();
    swap(env, 3_000 * ONE_USDC, 0);
    assert_eq!(open_note_balance(env, 'note', env.weth), ONE_ETH);
    assert_eq!(IERC20Dispatcher { contract_address: env.weth }.balance_of(env.pool), ONE_ETH);
    let weth = IERC20Dispatcher { contract_address: env.weth };
    let usdc = IERC20Dispatcher { contract_address: env.usdc };
    assert_eq!(weth.balance_of(env.anonymizer), 0);
    assert_eq!(usdc.balance_of(env.anonymizer), 0);
    assert_eq!(usdc.allowance(env.anonymizer, env.adapter), 0);
}

#[test]
#[should_panic(expected: 'Anon: output below price floor')]
fn test_bad_fill_is_rejected() {
    let env = setup();
    IMockSwapAdapterDispatcher { contract_address: env.adapter }.set_haircut_bps(200);
    swap(env, 3_000 * ONE_USDC, 0);
}

#[test]
#[should_panic(expected: 'Anon: output below price floor')]
fn test_caller_minimum_is_enforced() {
    let env = setup();
    IMockSwapAdapterDispatcher { contract_address: env.adapter }.set_haircut_bps(50);
    swap(env, 3_000 * ONE_USDC, ONE_ETH.try_into().unwrap());
}

#[test]
#[should_panic(expected: 'Anon: trade above size cap')]
fn test_size_cap() {
    let env = setup();
    swap(env, 10_001 * ONE_USDC, 0);
}

#[test]
#[should_panic(expected: 'Anon: caller is not the pool')]
fn test_only_pool_can_invoke() {
    let env = setup();
    start_cheat_caller_address(env.anonymizer, alice());
    IPrivateSwapAnonymizerDispatcher { contract_address: env.anonymizer }
        .privacy_invoke(env.usdc, 1, env.weth, 0, 'note', array![].span());
}

#[test]
#[should_panic(expected: 'Vault: token not allowed')]
fn test_allow_list() {
    let env = setup();
    let pool = IMockPrivacyPoolDispatcher { contract_address: env.pool };
    pool
        .invoke_external(
            env.anonymizer,
            env.usdc,
            ONE_USDC,
            invoke_calldata(env.usdc, ONE_USDC.try_into().unwrap(), env.strk, 0, 'note'),
        );
}

#[test]
#[should_panic(expected: 'Pausable: paused')]
fn test_pause_stops_swaps() {
    let env = setup();
    start_cheat_caller_address(env.anonymizer, owner());
    IPrivateSwapAnonymizerAdminDispatcher { contract_address: env.anonymizer }.pause();
    swap(env, ONE_USDC, 0);
}

#[test]
#[fuzzer(runs: 64)]
fn test_fuzz_floor_always_holds(amount: u64, haircut: u16) {
    let env = setup();
    let haircut_bps = haircut % 100; // within the 1% limit, so every fill must pass.
    IMockSwapAdapterDispatcher { contract_address: env.adapter }.set_haircut_bps(haircut_bps);
    let amount_in: u256 = (amount % 10_000_000_000).into() + 1_000;
    let floor = IPrivateSwapAnonymizerDispatcher { contract_address: env.anonymizer }
        .min_output(env.usdc, amount_in.try_into().unwrap(), env.weth, 0);
    swap(env, amount_in, 0);
    let got = open_note_balance(env, 'note', env.weth);
    assert!(got >= floor);
}

#[test]
#[should_panic(expected: 'Pool: note already deposited')]
fn test_open_note_takes_one_deposit() {
    let env = setup();
    swap(env, 3_000 * ONE_USDC, 0);
    swap(env, 3_000 * ONE_USDC, 0);
}

#[test]
#[should_panic(expected: 'Pool: note not found')]
fn test_swap_needs_an_open_note() {
    let env = setup();
    IMockPrivacyPoolDispatcher { contract_address: env.pool }
        .invoke_external(
            env.anonymizer,
            env.usdc,
            ONE_USDC,
            invoke_calldata(env.usdc, ONE_USDC.try_into().unwrap(), env.weth, 0, 'missing'),
        );
}
