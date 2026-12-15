use openzeppelin_interfaces::erc20::IERC20DispatcherTrait;
use private_vaults::interfaces::vault::{
    ICopyTradingVaultDispatcherTrait, IVaultAdminDispatcherTrait,
};
use private_vaults::types::FeeConfig;
use snforge_std::{start_cheat_block_timestamp_global, start_cheat_caller_address};
use crate::utils::{EnvTrait, ONE_USDC, alice, setup, setup_with_fees, treasury};

const START: u64 = 1_000_000;
const YEAR: u64 = 31_536_000;

fn management_only() -> FeeConfig {
    FeeConfig { entry_fee_bps: 0, exit_fee_bps: 0, management_fee_bps: 200 }
}

#[test]
fn test_management_fee_accrues_over_a_year() {
    start_cheat_block_timestamp_global(START);
    let env = setup_with_fees(management_only());
    let supply = env.deposit_as(alice(), 1_000 * ONE_USDC);

    start_cheat_block_timestamp_global(START + YEAR);
    let expected = supply * 200 / 10_000;
    assert_eq!(env.vault().pending_management_fee_shares(), expected);

    assert_eq!(env.vault().accrue_management_fee(), expected);
    assert_eq!(env.shares().balance_of(treasury()), expected);
    // Nothing more is owed in the same block.
    assert_eq!(env.vault().accrue_management_fee(), 0);
}

#[test]
fn test_fee_change_charges_elapsed_time_at_old_rate() {
    start_cheat_block_timestamp_global(START);
    let env = setup_with_fees(management_only());
    let supply = env.deposit_as(alice(), 1_000 * ONE_USDC);

    start_cheat_block_timestamp_global(START + YEAR / 2);
    env
        .as_owner_set_fee_config(
            FeeConfig { entry_fee_bps: 0, exit_fee_bps: 0, management_fee_bps: 0 },
        );

    assert_eq!(env.shares().balance_of(treasury()), supply * 100 / 10_000);
    start_cheat_block_timestamp_global(START + YEAR);
    assert_eq!(env.vault().pending_management_fee_shares(), 0);
}

#[test]
fn test_empty_vault_owes_no_management_fee() {
    start_cheat_block_timestamp_global(START);
    let env = setup_with_fees(management_only());

    start_cheat_block_timestamp_global(START + YEAR);
    assert_eq!(env.vault().accrue_management_fee(), 0);
}

#[test]
#[should_panic(expected: 'Vault: fee too high')]
fn test_fee_config_rejects_fees_above_cap() {
    let env = setup();
    env
        .as_owner_set_fee_config(
            FeeConfig { entry_fee_bps: 501, exit_fee_bps: 0, management_fee_bps: 0 },
        );
}

#[test]
#[should_panic(expected: 'Caller is not the owner')]
fn test_only_owner_can_set_fees() {
    let env = setup();
    start_cheat_caller_address(env.vault, alice());
    env
        .admin()
        .set_fee_config(FeeConfig { entry_fee_bps: 0, exit_fee_bps: 0, management_fee_bps: 0 });
}
