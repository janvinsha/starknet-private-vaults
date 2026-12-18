//! What the vault will and won't approve when the pool asks. Every case runs through the mock
//! pool, which asks the vault exactly as the live pool does.

use private_vaults::interfaces::factory::IVaultFactoryDispatcherTrait;
use private_vaults::interfaces::private_vault::{IPoolSignerDispatcherTrait, IPrivateVaultDispatcherTrait};
use private_vaults::mocks::privacy_pool::IMockPrivacyPoolDispatcherTrait;
use private_vaults::private_vault::PrivateVault::{GUARDIAN_ALONE, JOINT, LEADER_ALONE};
use private_vaults::strk20::actions::{
    ClientAction, ComputeAndInvokeInput, CreateEncNoteInput, CreateOpenNoteInput, DepositInput,
    InvokeExternalInput, OpenChannelInput, SetViewingKeyInput, WithdrawInput,
};
use snforge_std::signature::KeyPairTrait;
use snforge_std::signature::stark_curve::StarkCurveKeyPairImpl;
use snforge_std::start_cheat_block_timestamp_global;
use starknet::account::Call;
use starknet::{VALIDATED, get_block_timestamp};
use crate::utils::{
    EnvTrait, HeldNote, LEADER_SECRET, ONE_USDC, POOL_KEY, alice, deploy_token, no_fees, setup,
    stranger,
};

fn funded() -> (crate::utils::Env, HeldNote) {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    let note = env.shield(env.usdc, 1_000_000_000, 0);
    (env, note)
}

fn withdraw_to(env: @crate::utils::Env, to: starknet::ContractAddress) -> ClientAction {
    ClientAction::Withdraw(
        WithdrawInput { to_addr: to, token: *env.usdc, amount: 1_000_000_000, random: 'W' },
    )
}

#[test]
fn test_vault_advertises_custom_validation_only() {
    let env = setup();
    assert!(env.signer().supports_interface(private_vaults::constants::SRC5_ID));
    assert!(
        env.signer().supports_interface(private_vaults::constants::ICUSTOM_SIGNATURE_VALIDATION_ID),
    );
    assert!(!env.signer().supports_interface('IACCOUNT'));
    // A bare hash is never approved, so the pool's fallback paths can't skip the policy.
    assert_eq!(env.signer().is_valid_signature('ANY HASH', array![1, 2]), 0);
}

#[test]
fn test_joint_approves_register_shield_and_move() {
    let (env, note) = funded();
    // Move the note into two of the vault's own notes, then unshield one of them.
    env
        .run(
            JOINT,
            array![
                env.use_note(note), env.enc_note(env.usdc, 400_000_000, 1),
                env.enc_note(env.usdc, 600_000_000, 2),
            ]
                .span(),
        );
    env
        .unshield(
            JOINT, HeldNote { token: env.usdc, index: 1, amount: 400_000_000 }, 400_000_000, 3,
        );
    assert_eq!(env.balance_of(env.usdc, env.vault), 400 * ONE_USDC);
}

#[test]
fn test_either_signer_alone_can_move_and_unshield() {
    let (env, note) = funded();
    env
        .run(
            LEADER_ALONE,
            array![
                env.use_note(note), env.enc_note(env.usdc, 300_000_000, 1),
                env.enc_note(env.usdc, 700_000_000, 2),
            ]
                .span(),
        );
    env
        .unshield(
            GUARDIAN_ALONE,
            HeldNote { token: env.usdc, index: 2, amount: 700_000_000 },
            700_000_000,
            3,
        );
    assert_eq!(env.balance_of(env.usdc, env.vault), 700 * ONE_USDC);
}

#[test]
#[should_panic(expected: 'Policy: needs both signers')]
fn test_solo_cannot_shield() {
    let env = setup();
    env.deposit_as(alice(), 1_000 * ONE_USDC);
    env.register();
    env
        .run(
            LEADER_ALONE,
            array![
                ClientAction::Deposit(DepositInput { token: env.usdc, amount: 1_000_000 }),
                env.enc_note(env.usdc, 1_000_000, 0),
            ]
                .span(),
        );
}

#[test]
#[should_panic(expected: 'Policy: needs both signers')]
fn test_solo_cannot_withdraw_elsewhere() {
    let (env, note) = funded();
    env.run(GUARDIAN_ALONE, array![env.use_note(note), withdraw_to(@env, stranger())].span());
}

#[test]
#[should_panic(expected: 'Policy: needs both signers')]
fn test_solo_cannot_register() {
    let env = setup();
    env
        .run(
            LEADER_ALONE,
            array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span(),
        );
}

#[test]
#[should_panic(expected: 'Policy: needs both signers')]
fn test_solo_cannot_open_notes() {
    let (env, note) = funded();
    env
        .run(
            LEADER_ALONE,
            array![
                env.use_note(note), env.enc_note(env.usdc, 1_000_000_000, 1),
                ClientAction::CreateOpenNote(
                    CreateOpenNoteInput {
                        recipient_addr: env.vault,
                        recipient_public_key: env.public_key(),
                        token: env.weth,
                        index: 0,
                        random: 'O',
                    },
                ),
            ]
                .span(),
        );
}

#[test]
#[should_panic(expected: 'Policy: recipient not vault')]
fn test_joint_cannot_pay_a_note_to_someone_else() {
    let (env, note) = funded();
    env
        .run(
            JOINT,
            array![
                env.use_note(note),
                ClientAction::CreateEncNote(
                    CreateEncNoteInput {
                        recipient_addr: stranger(),
                        recipient_public_key: 'STRANGER_PK',
                        token: env.usdc,
                        amount: 1_000_000_000,
                        index: 0,
                        salt: 77,
                    },
                ),
            ]
                .span(),
        );
}

#[test]
#[should_panic(expected: 'Policy: recipient not vault')]
fn test_joint_cannot_use_a_foreign_public_key() {
    let (env, note) = funded();
    env
        .run(
            JOINT,
            array![
                env.use_note(note),
                ClientAction::CreateEncNote(
                    CreateEncNoteInput {
                        recipient_addr: env.vault,
                        recipient_public_key: 'OTHER_PK',
                        token: env.usdc,
                        amount: 1_000_000_000,
                        index: 1,
                        salt: 77,
                    },
                ),
            ]
                .span(),
        );
}

#[test]
#[should_panic(expected: 'Policy: recipient not vault')]
fn test_joint_cannot_open_channel_to_someone_else() {
    let env = setup();
    env
        .run(
            JOINT,
            array![
                ClientAction::OpenChannel(
                    OpenChannelInput {
                        recipient_addr: stranger(), index: 0, random: 'R', salt: 'S'
                    },
                ),
            ]
                .span(),
        );
}

#[test]
#[should_panic(expected: 'Policy: trade incomplete')]
fn test_joint_cannot_withdraw_elsewhere_without_a_trade() {
    let (env, note) = funded();
    env.run(JOINT, array![env.use_note(note), withdraw_to(@env, stranger())].span());
}

#[test]
#[should_panic(expected: 'Policy: one trade at a time')]
fn test_two_outside_withdrawals_refused() {
    let (env, note) = funded();
    env
        .run(
            JOINT,
            array![env.use_note(note), withdraw_to(@env, stranger()), withdraw_to(@env, alice()),]
                .span(),
        );
}

#[test]
#[should_panic(expected: 'Policy: invoke not allowed')]
fn test_external_invoke_refused() {
    let (env, _) = funded();
    env
        .run(
            JOINT,
            array![
                ClientAction::InvokeExternal(
                    InvokeExternalInput { contract_address: stranger(), calldata: array![].span() },
                ),
            ]
                .span(),
        );
}

#[test]
#[should_panic(expected: 'Policy: not the anonymizer')]
fn test_compute_only_on_the_anonymizer() {
    let (env, _) = funded();
    env
        .run(
            JOINT,
            array![
                ClientAction::ComputeAndInvoke(
                    ComputeAndInvokeInput {
                        contract_address: stranger(),
                        compute_additional_data: array![].span(),
                        invoke_additional_data: array![].span(),
                    },
                ),
            ]
                .span(),
        );
}

#[test]
#[should_panic(expected: 'Vault: token not allowed')]
fn test_untracked_token_refused() {
    let env = setup();
    let other = deploy_token("Other", "OTH", 18);
    env.register();
    env
        .run(
            JOINT,
            array![
                ClientAction::Deposit(DepositInput { token: other, amount: 1 }),
                env.enc_note(other, 1, 0),
            ]
                .span(),
        );
}

#[test]
#[should_panic(expected: 'Policy: wrong pool key')]
fn test_wrong_pool_key_refused() {
    let env = setup();
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    env.mock_pool().execute_client(env.vault, POOL_KEY + 1, actions, env.signature(JOINT, actions));
}

#[test]
#[should_panic(expected: 'Policy: bad signature')]
fn test_leader_cannot_sign_for_guardian() {
    let env = setup();
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let expires = get_block_timestamp() + 600;
    let mut signature = array![JOINT, expires.into()];
    env.sign_as(LEADER_SECRET, env.leader, actions, expires, ref signature);
    env.sign_as(LEADER_SECRET, env.guardian, actions, expires, ref signature);
    env.mock_pool().execute_client(env.vault, POOL_KEY, actions, signature.span());
}

#[test]
#[should_panic(expected: 'Policy: bad signature')]
fn test_signature_covers_the_actions() {
    let env = setup();
    let signed = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let sent = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'OTHER' })].span();
    env.mock_pool().execute_client(env.vault, POOL_KEY, sent, env.signature(JOINT, signed));
}

#[test]
#[should_panic(expected: 'Policy: bad signature')]
fn test_signature_for_one_vault_fails_on_another() {
    let env = setup();
    let other = env.create_vault(env.leader, no_fees(), crate::utils::default_guards(), 'OTHER');
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let signature = env.signature(JOINT, actions);
    env.mock_pool().execute_client(other, POOL_KEY, actions, signature);
}

#[test]
#[should_panic(expected: 'Policy: bad signature')]
fn test_unknown_kind_refused() {
    let env = setup();
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let mut signature = array![3];
    let full = env.signature(JOINT, actions);
    signature.append_span(full.slice(1, full.len() - 1));
    env.mock_pool().execute_client(env.vault, POOL_KEY, actions, signature.span());
}

#[test]
#[should_panic(expected: 'Policy: bad signature')]
fn test_trailing_signature_data_refused() {
    let env = setup();
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let mut signature = array![];
    signature.append_span(env.signature(JOINT, actions));
    signature.append(0);
    env.mock_pool().execute_client(env.vault, POOL_KEY, actions, signature.span());
}

#[test]
#[should_panic(expected: 'Policy: approval expired')]
fn test_expired_approval_refused() {
    let env = setup();
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let signature = env.signature(JOINT, actions);
    start_cheat_block_timestamp_global(get_block_timestamp() + 601);
    env.mock_pool().execute_client(env.vault, POOL_KEY, actions, signature);
}

#[test]
#[should_panic(expected: 'Policy: not one pool call')]
fn test_only_a_call_to_its_pool() {
    let env = setup();
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let call = *env.pool_calls(actions).at(0);
    let wrong = array![Call { to: stranger(), ..call }].span();
    env.signer().is_custom_signature_valid(wrong, array![].span(), env.signature(JOINT, actions));
}

#[test]
#[should_panic(expected: 'Policy: not one pool call')]
fn test_only_one_call() {
    let env = setup();
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let call = *env.pool_calls(actions).at(0);
    env
        .signer()
        .is_custom_signature_valid(
            array![call, call].span(), array![].span(), env.signature(JOINT, actions),
        );
}

#[test]
#[should_panic(expected: 'Policy: user is not vault')]
fn test_only_as_itself() {
    let env = setup();
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let call = *env.pool_calls(actions).at(0);
    let mut calldata = array![stranger().into()];
    calldata.append_span(call.calldata.slice(1, call.calldata.len() - 1));
    env
        .signer()
        .is_custom_signature_valid(
            array![Call { calldata: calldata.span(), ..call }].span(),
            array![].span(),
            env.signature(JOINT, actions),
        );
}

#[test]
fn test_direct_check_returns_validated() {
    let env = setup();
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    assert_eq!(
        env
            .signer()
            .is_custom_signature_valid(
                env.pool_calls(actions), array![].span(), env.signature(JOINT, actions),
            ),
        VALIDATED,
    );
}

/// The factory's owner moves the guardian; once the delay passes, the vault takes the new
/// guardian's signature and refuses the old one's, with no redeploy.
#[test]
fn test_vault_follows_the_factorys_guardian() {
    let env = setup();
    let new_secret: felt252 = 0x9e1d;
    let new_guardian = crate::utils::deploy(
        "MockAccount", array![KeyPairTrait::from_secret_key(new_secret).public_key],
    );
    snforge_std::start_cheat_caller_address(env.factory, crate::utils::factory_owner());
    env.factory().set_guardian(new_guardian);
    snforge_std::stop_cheat_caller_address(env.factory);
    env.warp(private_vaults::constants::GUARDIAN_CHANGE_DELAY);
    assert_eq!(env.vault().guardian(), new_guardian);

    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let expires = get_block_timestamp() + 600;
    let mut signature = array![JOINT, expires.into()];
    env.sign_as(LEADER_SECRET, env.leader, actions, expires, ref signature);
    env.sign_as(new_secret, new_guardian, actions, expires, ref signature);
    env.mock_pool().execute_client(env.vault, POOL_KEY, actions, signature.span());
}

#[test]
#[should_panic(expected: 'Policy: bad signature')]
fn test_old_guardian_refused_after_change() {
    let env = setup();
    let other = crate::utils::deploy(
        "MockAccount", array![KeyPairTrait::from_secret_key(0x9e1d).public_key],
    );
    snforge_std::start_cheat_caller_address(env.factory, crate::utils::factory_owner());
    env.factory().set_guardian(other);
    snforge_std::stop_cheat_caller_address(env.factory);
    env.warp(private_vaults::constants::GUARDIAN_CHANGE_DELAY);
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    env.mock_pool().execute_client(env.vault, POOL_KEY, actions, env.signature(JOINT, actions));
}

/// If the factory ever named a vault's own leader as guardian, one party would hold both keys,
/// so the vault refuses joint signatures.
#[test]
#[should_panic(expected: 'Vault: leader is guardian')]
fn test_joint_refused_when_leader_is_guardian() {
    let env = setup();
    snforge_std::start_cheat_caller_address(env.factory, crate::utils::factory_owner());
    env.factory().set_guardian(env.leader);
    snforge_std::stop_cheat_caller_address(env.factory);
    env.warp(private_vaults::constants::GUARDIAN_CHANGE_DELAY);
    let actions = array![ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' })].span();
    let expires = get_block_timestamp() + 600;
    let mut signature = array![JOINT, expires.into()];
    env.sign_as(LEADER_SECRET, env.leader, actions, expires, ref signature);
    env.sign_as(LEADER_SECRET, env.leader, actions, expires, ref signature);
    env.mock_pool().execute_client(env.vault, POOL_KEY, actions, signature.span());
}
