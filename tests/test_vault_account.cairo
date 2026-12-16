use private_vaults::interfaces::private_vault::IPrivateVaultDispatcherTrait;
use private_vaults::interfaces::vault_account::TradeEntrypoint;
use snforge_std::signature::KeyPairTrait;
use snforge_std::signature::stark_curve::{StarkCurveKeyPairImpl, StarkCurveSignerImpl};
use snforge_std::{
    start_cheat_caller_address, start_cheat_signature_global, start_cheat_transaction_hash_global,
    start_cheat_transaction_version_global,
};
use starknet::ContractAddress;
use starknet::account::Call;
use crate::private_utils::{PEnvTrait, psetup};
use crate::utils::{ONE_USDC, alice, deploy, leader};

#[starknet::interface]
trait IAccount<T> {
    fn __validate__(self: @T, calls: Array<Call>) -> felt252;
    fn __execute__(ref self: T, calls: Array<Call>) -> Array<Span<felt252>>;
    fn is_valid_signature(self: @T, hash: felt252, signature: Array<felt252>) -> felt252;
    fn supports_interface(self: @T, interface_id: felt252) -> bool;
}

const TX_HASH: felt252 = 0x1234567890abcdef;
const TRADE_SELECTOR: felt252 = selector!("transact");

#[derive(Drop)]
struct Keys {
    leader: snforge_std::signature::KeyPair<felt252, felt252>,
    guardian: snforge_std::signature::KeyPair<felt252, felt252>,
}

fn keys() -> Keys {
    Keys {
        leader: KeyPairTrait::from_secret_key(0x1111),
        guardian: KeyPairTrait::from_secret_key(0x2222),
    }
}

fn deploy_account(
    vault: ContractAddress, pool: ContractAddress, usdc: ContractAddress,
) -> ContractAddress {
    let k = keys();
    let mut calldata = array![];
    vault.serialize(ref calldata);
    pool.serialize(ref calldata);
    k.leader.public_key.serialize(ref calldata);
    k.guardian.public_key.serialize(ref calldata);
    0.serialize(ref calldata);
    array![usdc].span().serialize(ref calldata);
    array![TradeEntrypoint { target: pool, selector: TRADE_SELECTOR }]
        .span()
        .serialize(ref calldata);
    deploy("VaultAccount", calldata)
}

fn joint_signature(hash: felt252) -> Array<felt252> {
    let k = keys();
    let (rl, sl) = k.leader.sign(hash).unwrap();
    let (rg, sg) = k.guardian.sign(hash).unwrap();
    array![0, rl, sl, rg, sg]
}

fn setup() -> (crate::private_utils::PEnv, IAccountDispatcher) {
    let env = psetup();
    let account = deploy_account(env.vault, env.pool, env.usdc);
    start_cheat_transaction_hash_global(TX_HASH);
    start_cheat_transaction_version_global(3);
    start_cheat_caller_address(account, 0.try_into().unwrap());
    (env, IAccountDispatcher { contract_address: account })
}

#[test]
fn test_joint_signature_validates() {
    let (_, account) = setup();
    start_cheat_signature_global(joint_signature(TX_HASH).span());
    assert_eq!(account.__validate__(array![]), starknet::VALIDATED);
    assert_eq!(account.is_valid_signature(TX_HASH, joint_signature(TX_HASH)), starknet::VALIDATED);
}

#[test]
#[should_panic(expected: 'Account: invalid signature')]
fn test_leader_alone_cannot_sign() {
    let (_, account) = setup();
    let (r, s) = keys().leader.sign(TX_HASH).unwrap();
    start_cheat_signature_global(array![0, r, s, r, s].span());
    account.__validate__(array![]);
}

#[test]
fn test_single_key_is_not_a_valid_snip6_signature() {
    let (_, account) = setup();
    let (r, s) = keys().guardian.sign(TX_HASH).unwrap();
    assert_eq!(account.is_valid_signature(TX_HASH, array![1, r, s]), 0);
}

#[test]
#[should_panic(expected: 'Account: target not allowed')]
fn test_unknown_target_blocked() {
    let (_, account) = setup();
    start_cheat_signature_global(joint_signature(TX_HASH).span());
    account
        .__execute__(
            array![
                Call { to: alice(), selector: selector!("transfer"), calldata: array![].span() }
            ],
        );
}

#[test]
#[should_panic(expected: 'Account: trading not allowed')]
fn test_trades_blocked_while_vault_disallows() {
    let (env, account) = setup();
    assert!(!env.vault().is_trading_allowed());
    start_cheat_signature_global(joint_signature(TX_HASH).span());
    account
        .__execute__(
            array![Call { to: env.pool, selector: TRADE_SELECTOR, calldata: array![].span() }],
        );
}

#[test]
#[should_panic(expected: 'Vault: not in escape mode')]
fn test_escape_key_only_in_escape_mode() {
    let (env, account) = setup();
    let (r, s) = keys().guardian.sign(TX_HASH).unwrap();
    start_cheat_signature_global(array![1, r, s].span());
    let mut calldata = array![];
    env.vault.serialize(ref calldata);
    ONE_USDC.serialize(ref calldata);
    account
        .__execute__(
            array![
                Call { to: env.usdc, selector: selector!("transfer"), calldata: calldata.span() }
            ],
        );
}

#[test]
#[should_panic(expected: 'Account: invalid caller')]
fn test_only_protocol_calls_execute() {
    let (_, account) = setup();
    start_cheat_caller_address(account.contract_address, leader());
    account.__execute__(array![]);
}

#[test]
fn test_supports_src6() {
    let (_, account) = setup();
    assert!(account.supports_interface(private_vaults::vault_account::VaultAccount::ISRC6_ID));
}
