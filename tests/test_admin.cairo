use openzeppelin_interfaces::erc20::{IERC20MetadataDispatcher, IERC20MetadataDispatcherTrait};
use openzeppelin_interfaces::ownable::{IOwnableTwoStepDispatcher, IOwnableTwoStepDispatcherTrait};
use private_vaults::interfaces::vault::{
    ICopyTradingVaultDispatcherTrait, IVaultAdminDispatcherTrait,
};
use private_vaults::mocks::erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use snforge_std::{start_cheat_caller_address, stop_cheat_caller_address};
use starknet::ContractAddress;
use crate::utils::{EnvTrait, alice, deploy_token, leader, owner, setup};

#[test]
fn test_constructor_sets_configuration() {
    let env = setup();
    let vault = env.vault();

    assert_eq!(vault.asset(), env.usdc);
    assert_eq!(vault.leader(), leader());
    assert_eq!(vault.tracked_tokens(), array![env.usdc, env.weth, env.strk]);
    // USDC has 6 decimals; shares add a 3-decimal offset.
    let metadata = IERC20MetadataDispatcher { contract_address: env.vault };
    assert_eq!(metadata.decimals(), 9);
    assert_eq!(metadata.symbol(), "cvUSDC");
}

#[test]
fn test_remove_token_keeps_list_compact() {
    let env = setup();
    start_cheat_caller_address(env.vault, owner());

    env.admin().remove_token(env.weth);

    assert_eq!(env.vault().tracked_tokens(), array![env.usdc, env.strk]);
    assert!(!env.vault().is_token_allowed(env.weth));
}

#[test]
#[should_panic(expected: 'Vault: cannot remove asset')]
fn test_cannot_remove_base_asset() {
    let env = setup();
    start_cheat_caller_address(env.vault, owner());
    env.admin().remove_token(env.usdc);
}

#[test]
#[should_panic(expected: 'Vault: token has balance')]
fn test_cannot_remove_token_with_balance() {
    let env = setup();
    IMockERC20Dispatcher { contract_address: env.weth }.mint(env.vault, 1);
    start_cheat_caller_address(env.vault, owner());
    env.admin().remove_token(env.weth);
}

#[test]
#[should_panic(expected: 'Vault: token already allowed')]
fn test_add_token_rejects_duplicates() {
    let env = setup();
    env.as_owner_add_token(env.weth);
}

#[test]
#[should_panic(expected: 'Vault: too many tokens')]
fn test_add_token_enforces_limit() {
    let env = setup();
    // Three tokens are tracked, so five more reach the limit of eight and the sixth reverts.
    let mut extra: Array<ContractAddress> = array![];
    for _ in 0..6_u8 {
        extra.append(deploy_token("Extra", "XTR", 18));
    }
    for token in extra {
        env.as_owner_add_token(token);
    }
}

#[test]
#[should_panic(expected: 'Caller is not the owner')]
fn test_only_owner_can_change_leader() {
    let env = setup();
    start_cheat_caller_address(env.vault, alice());
    env.admin().set_leader(alice());
}

#[test]
#[should_panic(expected: 'Vault: zero address')]
fn test_set_leader_rejects_zero_address() {
    let env = setup();
    start_cheat_caller_address(env.vault, owner());
    env.admin().set_leader(0.try_into().unwrap());
}

#[test]
fn test_ownership_transfer_is_two_step() {
    let env = setup();
    let ownable = IOwnableTwoStepDispatcher { contract_address: env.vault };

    start_cheat_caller_address(env.vault, owner());
    ownable.transfer_ownership(alice());
    stop_cheat_caller_address(env.vault);
    assert_eq!(ownable.owner(), owner());
    assert_eq!(ownable.pending_owner(), alice());

    start_cheat_caller_address(env.vault, alice());
    ownable.accept_ownership();
    assert_eq!(ownable.owner(), alice());
}
