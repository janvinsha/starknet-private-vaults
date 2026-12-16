use openzeppelin_interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use openzeppelin_interfaces::ownable::{IOwnableDispatcher, IOwnableDispatcherTrait};
use private_vaults::interfaces::vault::{
    ICopyTradingVaultDispatcher, ICopyTradingVaultDispatcherTrait, IVaultAdminDispatcher,
    IVaultAdminDispatcherTrait, IVaultTradingDispatcher, IVaultTradingDispatcherTrait,
};
use private_vaults::interfaces::vault_factory::{
    IVaultFactoryDispatcher, IVaultFactoryDispatcherTrait,
};
use private_vaults::mocks::erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use private_vaults::types::FeeConfig;
use private_vaults::vault_factory::VaultFactory;
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, EventSpyAssertionsTrait, declare, spy_events,
    start_cheat_caller_address, stop_cheat_caller_address,
};
use starknet::{ClassHash, ContractAddress, SyscallResultTrait};
use crate::utils::{ONE_USDC, alice, bob, default_fees, deploy, leader, setup};

#[derive(Copy, Drop)]
struct FactoryEnv {
    factory: ContractAddress,
    usdc: ContractAddress,
    weth: ContractAddress,
    strk: ContractAddress,
    adapter: ContractAddress,
    oracle: ContractAddress,
}

fn vault_class() -> ClassHash {
    *declare("CopyTradingVault").unwrap_syscall().contract_class().class_hash
}

fn deploy_factory(extra: Array<ContractAddress>) -> FactoryEnv {
    // Reuse the standard test tokens, oracle and adapter.
    let env = setup();
    let mut calldata = array![];
    vault_class().serialize(ref calldata);
    env.usdc.serialize(ref calldata);
    env.adapter.serialize(ref calldata);
    env.oracle.serialize(ref calldata);
    extra.serialize(ref calldata);
    let factory = deploy("VaultFactory", calldata);
    FactoryEnv {
        factory,
        usdc: env.usdc,
        weth: env.weth,
        strk: env.strk,
        adapter: env.adapter,
        oracle: env.oracle,
    }
}

fn setup_factory() -> FactoryEnv {
    let env = setup();
    let mut calldata = array![];
    vault_class().serialize(ref calldata);
    env.usdc.serialize(ref calldata);
    env.adapter.serialize(ref calldata);
    env.oracle.serialize(ref calldata);
    array![env.weth, env.strk].serialize(ref calldata);
    let factory = deploy("VaultFactory", calldata);
    FactoryEnv {
        factory,
        usdc: env.usdc,
        weth: env.weth,
        strk: env.strk,
        adapter: env.adapter,
        oracle: env.oracle,
    }
}

fn factory(env: FactoryEnv) -> IVaultFactoryDispatcher {
    IVaultFactoryDispatcher { contract_address: env.factory }
}

fn create_as(
    env: FactoryEnv, who: ContractAddress, name: ByteArray, fees: FeeConfig,
) -> ContractAddress {
    start_cheat_caller_address(env.factory, who);
    let vault = factory(env).create_vault(name, "cvX", fees, 100);
    stop_cheat_caller_address(env.factory);
    vault
}

#[test]
fn test_factory_stores_configuration() {
    let env = setup_factory();
    let f = factory(env);
    assert_eq!(f.vault_class_hash(), vault_class());
    assert_eq!(f.asset(), env.usdc);
    assert_eq!(f.swap_adapter(), env.adapter);
    assert_eq!(f.price_oracle(), env.oracle);
    assert_eq!(f.extra_tokens(), array![env.weth, env.strk]);
    assert_eq!(f.vault_count(), 0);
}

#[test]
fn test_any_wallet_creates_a_vault_and_leads_it() {
    let env = setup_factory();
    let vault = create_as(env, alice(), "Alice Momentum", default_fees());

    let v = ICopyTradingVaultDispatcher { contract_address: vault };
    assert_eq!(v.leader(), alice());
    assert_eq!(v.treasury(), alice());
    assert_eq!(v.asset(), env.usdc);
    assert_eq!(v.swap_adapter(), env.adapter);
    assert_eq!(v.price_oracle(), env.oracle);
    assert_eq!(v.fee_config(), default_fees());
    assert_eq!(v.max_slippage_bps(), 100);
    assert_eq!(v.tracked_tokens(), array![env.usdc, env.weth, env.strk]);
    // The factory keeps ownership, so nobody can change the vault later.
    assert_eq!(IOwnableDispatcher { contract_address: vault }.owner(), env.factory);

    let f = factory(env);
    assert_eq!(f.vault_count(), 1);
    assert_eq!(f.vaults(0, 10), array![vault]);
    assert_eq!(f.vaults_of(alice()), array![vault]);
    assert!(f.is_vault(vault));
    assert!(!f.is_vault(env.usdc));
}

#[test]
fn test_each_leader_gets_its_own_vaults() {
    let env = setup_factory();
    let a1 = create_as(env, alice(), "A one", default_fees());
    let b1 = create_as(env, bob(), "B one", default_fees());
    let a2 = create_as(env, alice(), "A two", default_fees());

    let f = factory(env);
    assert_eq!(f.vault_count(), 3);
    assert_eq!(f.vaults(0, 10), array![a1, b1, a2]);
    assert_eq!(f.vaults(1, 1), array![b1]);
    assert_eq!(f.vaults(5, 10), array![]);
    assert_eq!(f.vaults_of(alice()), array![a1, a2]);
    assert_eq!(f.vaults_of(bob()), array![b1]);
    assert_eq!(f.vaults_of(leader()), array![]);
}

#[test]
fn test_created_vault_runs_deposit_swap_and_redeem() {
    let env = setup_factory();
    let zero = FeeConfig { entry_fee_bps: 0, exit_fee_bps: 0, management_fee_bps: 0 };
    let vault = create_as(env, alice(), "Alice", zero);
    let v = ICopyTradingVaultDispatcher { contract_address: vault };

    // Bob follows Alice.
    let amount = 1_000 * ONE_USDC;
    IMockERC20Dispatcher { contract_address: env.usdc }.mint(bob(), amount);
    start_cheat_caller_address(env.usdc, bob());
    IERC20Dispatcher { contract_address: env.usdc }.approve(vault, amount);
    stop_cheat_caller_address(env.usdc);
    start_cheat_caller_address(vault, bob());
    let shares = v.deposit(amount, bob(), 0);
    stop_cheat_caller_address(vault);
    assert!(shares > 0);

    // Alice trades as the leader.
    start_cheat_caller_address(vault, alice());
    let out = IVaultTradingDispatcher { contract_address: vault }
        .execute_swap(env.usdc, env.weth, 400 * ONE_USDC, 0, array![].span());
    stop_cheat_caller_address(vault);
    assert!(out > 0);

    // Bob leaves with his slice of both tokens.
    start_cheat_caller_address(vault, bob());
    v.redeem(shares, bob());
    stop_cheat_caller_address(vault);
    assert!(IERC20Dispatcher { contract_address: env.weth }.balance_of(bob()) > 0);
    assert!(IERC20Dispatcher { contract_address: env.usdc }.balance_of(bob()) > 0);
}

#[test]
#[should_panic(expected: 'Vault: caller is not leader')]
fn test_only_the_creator_can_trade() {
    let env = setup_factory();
    let vault = create_as(env, alice(), "Alice", default_fees());
    start_cheat_caller_address(vault, bob());
    IVaultTradingDispatcher { contract_address: vault }
        .execute_swap(env.usdc, env.weth, 1, 0, array![].span());
}

#[test]
#[should_panic(expected: 'Caller is not the owner')]
fn test_leader_cannot_change_terms_after_creation() {
    let env = setup_factory();
    let vault = create_as(env, alice(), "Alice", default_fees());
    start_cheat_caller_address(vault, alice());
    IVaultAdminDispatcher { contract_address: vault }.set_fee_config(default_fees());
}

#[test]
#[should_panic(expected: 'Vault: fee too high')]
fn test_fee_caps_apply_to_created_vaults() {
    let env = setup_factory();
    create_as(
        env,
        alice(),
        "Greedy",
        FeeConfig { entry_fee_bps: 501, exit_fee_bps: 0, management_fee_bps: 0 },
    );
}

#[test]
#[should_panic(expected: 'Vault: slippage bps too high')]
fn test_slippage_cap_applies_to_created_vaults() {
    let env = setup_factory();
    start_cheat_caller_address(env.factory, alice());
    factory(env).create_vault("Loose", "cvL", default_fees(), 1_001);
}

#[test]
#[should_panic(expected: 'Factory: bad name or symbol')]
fn test_empty_name_is_rejected() {
    let env = setup_factory();
    create_as(env, alice(), "", default_fees());
}

#[test]
#[should_panic(expected: 'Vault: token already allowed')]
fn test_factory_rejects_duplicate_tokens() {
    let env = setup();
    deploy_factory(array![env.weth, env.weth]);
}

#[test]
fn test_create_emits_event() {
    let env = setup_factory();
    let mut spy = spy_events();
    let vault = create_as(env, alice(), "Alice", default_fees());
    spy
        .assert_emitted(
            @array![
                (
                    env.factory,
                    VaultFactory::Event::VaultCreated(
                        VaultFactory::VaultCreated {
                            vault,
                            leader: alice(),
                            index: 0,
                            name: "Alice",
                            symbol: "cvX",
                            fee_config: default_fees(),
                            max_slippage_bps: 100,
                        },
                    ),
                ),
            ],
        );
}
