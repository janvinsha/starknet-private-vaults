//! Anyone can open a vault; the factory checks the choices that are theirs to make.

use private_vaults::interfaces::factory::{CreateVaultParams, IVaultFactoryDispatcherTrait};
use private_vaults::interfaces::private_vault::IPrivateVaultDispatcherTrait;
use private_vaults::nav_hash::nullifier_key_hash;
use snforge_std::{start_cheat_caller_address, stop_cheat_caller_address};
use core::num::traits::Zero;
use private_vaults::constants::GUARDIAN_CHANGE_DELAY;
use starknet::ContractAddress;
use crate::utils::{
    Env, EnvTrait, POOL_KEY, START, alice, bob, default_guards, deploy_infrastructure, deploy_token,
    factory_owner, no_fees,
};

fn params(env: @Env, salt: felt252) -> CreateVaultParams {
    CreateVaultParams {
        name: "Alice Index",
        symbol: "vfA",
        asset: *env.usdc,
        tokens: array![*env.weth].span(),
        nullifier_key_hash: nullifier_key_hash(POOL_KEY),
        fee_config: no_fees(),
        guards: default_guards(),
        salt,
    }
}

fn create_as(env: @Env, who: ContractAddress, params: CreateVaultParams) -> ContractAddress {
    start_cheat_caller_address(*env.factory, who);
    let vault = env.factory().create_vault(params);
    stop_cheat_caller_address(*env.factory);
    vault
}

#[test]
fn test_anyone_creates_and_leads_a_vault() {
    let env = deploy_infrastructure();
    let a = create_as(@env, alice(), params(@env, 1));
    let b = create_as(@env, bob(), params(@env, 1));
    let a2 = create_as(@env, alice(), params(@env, 2));
    assert_eq!(env.factory().vault_count(), 3);
    assert_eq!(env.factory().vaults(0, 10), array![a, b, a2]);
    assert_eq!(env.factory().vaults_of(alice()), array![a, a2]);
    assert_eq!(env.factory().vaults_of(bob()), array![b]);
    assert_eq!(env.factory().vault_at(1), b);
    let vault = Env { vault: a, ..env }.vault();
    assert_eq!(vault.leader(), alice());
    assert_eq!(vault.guardian(), env.guardian);
    assert_eq!(vault.factory(), env.factory);
    assert_eq!(vault.tracked_tokens(), array![env.usdc, env.weth]);
    assert_eq!(vault.infrastructure(), (env.pool, env.anonymizer, env.guard, env.reporter));
}

#[test]
fn test_factory_lists_what_it_shares() {
    let env = deploy_infrastructure();
    assert_eq!(env.factory().routers(), array![env.dex]);
    assert_eq!(env.factory().infrastructure(), (env.pool, env.anonymizer, env.guard, env.reporter));
    assert_eq!(env.factory().allowed_tokens().len(), 3);
}

#[test]
#[should_panic(expected: 'Vault: leader is guardian')]
fn test_guardian_cannot_lead() {
    let env = deploy_infrastructure();
    create_as(@env, env.guardian, params(@env, 1));
}

#[test]
fn test_factory_sets_the_guardian() {
    let env = deploy_infrastructure();
    assert_eq!(env.factory().guardian(), env.guardian);
    assert_eq!(env.factory().owner(), factory_owner());
    assert_eq!(env.factory().pending_guardian(), (Zero::zero(), 0));
}

#[test]
fn test_new_guardian_takes_over_every_vault_after_the_delay() {
    let env = deploy_infrastructure();
    let a = create_as(@env, alice(), params(@env, 1));
    let vault = Env { vault: a, ..env }.vault();
    start_cheat_caller_address(env.factory, factory_owner());
    env.factory().set_guardian(bob());
    stop_cheat_caller_address(env.factory);
    let effective_at = START + GUARDIAN_CHANGE_DELAY;
    assert_eq!(env.factory().pending_guardian(), (bob(), effective_at));
    // Nothing changes until the delay has passed, so depositors see it coming.
    env.warp(GUARDIAN_CHANGE_DELAY - 1);
    assert_eq!(vault.guardian(), env.guardian);
    env.warp(1);
    assert_eq!(vault.guardian(), bob());
    assert_eq!(env.factory().guardian(), bob());
    assert_eq!(env.factory().pending_guardian(), (Zero::zero(), 0));
    // A vault created later uses the new guardian too.
    let b = create_as(@env, alice(), params(@env, 2));
    assert_eq!(Env { vault: b, ..env }.vault().guardian(), bob());
}

#[test]
fn test_rescheduling_keeps_a_guardian_that_already_took_over() {
    let env = deploy_infrastructure();
    start_cheat_caller_address(env.factory, factory_owner());
    env.factory().set_guardian(bob());
    env.warp(GUARDIAN_CHANGE_DELAY);
    env.factory().set_guardian(alice());
    stop_cheat_caller_address(env.factory);
    assert_eq!(env.factory().guardian(), bob());
}

#[test]
#[should_panic(expected: 'Factory: caller is not owner')]
fn test_only_owner_sets_guardian() {
    let env = deploy_infrastructure();
    start_cheat_caller_address(env.factory, alice());
    env.factory().set_guardian(bob());
}

#[test]
fn test_owner_hands_on_the_role() {
    let env = deploy_infrastructure();
    start_cheat_caller_address(env.factory, factory_owner());
    env.factory().transfer_ownership(alice());
    stop_cheat_caller_address(env.factory);
    assert_eq!(env.factory().owner(), alice());
    start_cheat_caller_address(env.factory, alice());
    env.factory().set_guardian(bob());
}

#[test]
#[should_panic(expected: 'Factory: caller is not owner')]
fn test_old_owner_loses_the_role() {
    let env = deploy_infrastructure();
    start_cheat_caller_address(env.factory, factory_owner());
    env.factory().transfer_ownership(alice());
    env.factory().set_guardian(bob());
}

#[test]
#[should_panic(expected: 'Vault: token not allowed')]
fn test_only_listed_tokens() {
    let env = deploy_infrastructure();
    let other = deploy_token("Other", "OTH", 18);
    let mut p = params(@env, 1);
    p.tokens = array![other].span();
    create_as(@env, alice(), p);
}

#[test]
#[should_panic(expected: 'Vault: token already allowed')]
fn test_asset_not_listed_twice() {
    let env = deploy_infrastructure();
    let mut p = params(@env, 1);
    p.tokens = array![env.usdc].span();
    create_as(@env, alice(), p);
}

#[test]
#[should_panic(expected: 'Vault: zero pool key hash')]
fn test_needs_a_pool_key() {
    let env = deploy_infrastructure();
    let mut p = params(@env, 1);
    p.nullifier_key_hash = 0;
    create_as(@env, alice(), p);
}

#[test]
#[should_panic(expected: 'Vault: fee too high')]
fn test_fee_limits() {
    let env = deploy_infrastructure();
    let mut p = params(@env, 1);
    p.fee_config.management_fee_bps = 501;
    create_as(@env, alice(), p);
}

#[test]
#[should_panic(expected: 'Vault: guard out of range')]
fn test_guard_limits() {
    let env = deploy_infrastructure();
    let mut p = params(@env, 1);
    p.guards.max_slippage_bps = 0;
    create_as(@env, alice(), p);
}

#[test]
#[should_panic(expected: 'Factory: bad name or symbol')]
fn test_needs_a_name() {
    let env = deploy_infrastructure();
    let mut p = params(@env, 1);
    p.name = "";
    create_as(@env, alice(), p);
}

#[test]
#[should_panic(expected: 'Factory: salt already used')]
fn test_same_leader_and_salt_twice_fails() {
    let env = deploy_infrastructure();
    create_as(@env, alice(), params(@env, 1));
    create_as(@env, alice(), params(@env, 1));
}
