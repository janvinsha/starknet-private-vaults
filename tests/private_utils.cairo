//! Helpers for the private vault tests: a deployed vault with a stand-in pool and oracle, the
//! real NAV reporter, and a way to submit its report with the proof facts the sequencer would set.

use core::dict::{Felt252Dict, Felt252DictTrait};
use openzeppelin_interfaces::erc20::{
    IERC20Dispatcher, IERC20DispatcherTrait, IERC20MetadataDispatcherTrait,
};
use private_vaults::interfaces::nav_reporter::{
    INavReporterDispatcher, INavReporterDispatcherTrait, NavReportInput, NoteOpening,
};
use private_vaults::interfaces::price_oracle::{IPriceOracleDispatcher, IPriceOracleDispatcherTrait};
use private_vaults::interfaces::private_vault::{
    IPrivateVaultAdminDispatcher, IPrivateVaultAdminDispatcherTrait, IPrivateVaultDispatcher,
    IPrivateVaultDispatcherTrait, IPrivateVaultNavDispatcher, IPrivateVaultNavDispatcherTrait,
    IPrivateVaultOperationsDispatcher, IPrivateVaultOperationsDispatcherTrait,
};
use private_vaults::mocks::erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use private_vaults::mocks::price_oracle::{
    IMockPriceOracleDispatcher, IMockPriceOracleDispatcherTrait,
};
use private_vaults::mocks::privacy_pool::{
    IMockPrivacyPoolDispatcher, IMockPrivacyPoolDispatcherTrait,
};
use private_vaults::nav_hash::{TokenSnapshot, nullifier_key_hash};
use private_vaults::strk20::hashes;
use private_vaults::strk20::objects::{Note, OPEN_NOTE_SALT};
use private_vaults::strk20::proof_facts::{ProofFacts, VIRTUAL_SNOS, VIRTUAL_SNOS0, message_hash};
use private_vaults::types::{Checkpoint, ConfigChange, FeeConfig, Guards, NavReport};
use snforge_std::{
    CheatSpan, cheat_proof_facts, start_cheat_block_timestamp_global, start_cheat_caller_address,
    stop_cheat_caller_address,
};
use starknet::{ContractAddress, get_block_timestamp};
use crate::utils::{
    STRK_PRICE, USDC_PRICE, WETH_PRICE, deploy, deploy_token, leader, owner, treasury,
};

/// The vault account's pool private key: it makes the account's nullifiers.
pub const OWNER_KEY: felt252 = 0x5eed_0f_7e57_ac_c0;
/// Whoever sent the vault account its notes, and their key.
pub const SENDER_KEY: felt252 = 0x5e_4de4;
pub const ENC_SALT: u128 = 77;
pub const HOLDINGS_SALT: felt252 = 'HOLDINGS_SALT';
pub const DAY: u64 = 86_400;
pub const START: u64 = 1_000_000;

pub fn guardian() -> ContractAddress {
    'GUARDIAN'.try_into().unwrap()
}

pub fn account() -> ContractAddress {
    'VAULT_ACCOUNT'.try_into().unwrap()
}

pub fn sender() -> ContractAddress {
    'NOTE_SENDER'.try_into().unwrap()
}

pub fn default_guards() -> Guards {
    Guards {
        max_nav_age: DAY,
        min_epoch_interval: 3_600,
        loss_stop_bps: 2_000,
        min_leader_stake_bps: 500,
        payout_tolerance_bps: 50,
        vault_deposit_cap: 0,
        depositor_cap: 0,
        escape_delay: 3 * DAY,
        escape_unshield_window: 2 * DAY,
    }
}

pub fn no_fees() -> FeeConfig {
    FeeConfig { entry_fee_bps: 0, exit_fee_bps: 0, management_fee_bps: 0 }
}

#[derive(Copy, Drop)]
pub struct PEnv {
    pub vault: ContractAddress,
    pub usdc: ContractAddress,
    pub weth: ContractAddress,
    pub strk: ContractAddress,
    pub oracle: ContractAddress,
    pub pool: ContractAddress,
    pub reporter: ContractAddress,
}

pub fn psetup() -> PEnv {
    psetup_with(no_fees(), default_guards())
}

/// Deploys a USDC vault tracking WETH, with its vault account set and NAV ready to prove.
pub fn psetup_with(fee_config: FeeConfig, guards: Guards) -> PEnv {
    start_cheat_block_timestamp_global(START);
    let usdc = deploy_token("USD Coin", "USDC", 6);
    let weth = deploy_token("Wrapped Ether", "WETH", 18);
    let strk = deploy_token("Starknet Token", "STRK", 18);
    let oracle = deploy("MockPriceOracle", array![]);
    let prices = IMockPriceOracleDispatcher { contract_address: oracle };
    prices.set_price(usdc, USDC_PRICE);
    prices.set_price(weth, WETH_PRICE);
    prices.set_price(strk, STRK_PRICE);
    let pool = deploy("MockPrivacyPool", array![]);
    let reporter = deploy("NavReporter", array![pool.into()]);

    let mut calldata = array![];
    let name: ByteArray = "Private Copy Vault USDC";
    let symbol: ByteArray = "pvUSDC";
    name.serialize(ref calldata);
    symbol.serialize(ref calldata);
    usdc.serialize(ref calldata);
    owner().serialize(ref calldata);
    leader().serialize(ref calldata);
    guardian().serialize(ref calldata);
    treasury().serialize(ref calldata);
    oracle.serialize(ref calldata);
    reporter.serialize(ref calldata);
    nullifier_key_hash(OWNER_KEY).serialize(ref calldata);
    fee_config.serialize(ref calldata);
    guards.serialize(ref calldata);
    DAY.serialize(ref calldata);
    let vault = deploy("PrivateCopyVault", calldata);

    let env = PEnv { vault, usdc, weth, strk, oracle, pool, reporter };
    start_cheat_caller_address(vault, owner());
    env.admin().initialize_vault_account(account());
    stop_cheat_caller_address(vault);
    // The vault account registers its key with the pool, and a sender opens a channel to it.
    let mock_pool = IMockPrivacyPoolDispatcher { contract_address: pool };
    mock_pool.register(account(), OWNER_KEY);
    mock_pool.open_channel(env.channel_marker());
    env.timelocked(ConfigChange::AddToken(weth));
    env
}

/// A note the vault account holds in the pool.
#[derive(Copy, Drop)]
pub struct TestNote {
    pub token: ContractAddress,
    pub amount: u128,
    pub encrypted: bool,
}

pub fn open_note(token: ContractAddress, amount: u128) -> TestNote {
    TestNote { token, amount, encrypted: false }
}

pub fn enc_note(token: ContractAddress, amount: u128) -> TestNote {
    TestNote { token, amount, encrypted: true }
}

/// Sorts openings by note id, as the reporter requires.
pub fn sort_openings(
    openings: Span<NoteOpening>, tokens: Span<TokenSnapshot>,
) -> Span<NoteOpening> {
    let mut items: Array<(u256, NoteOpening)> = array![];
    for opening in openings {
        let token = *tokens.at(*opening.token_index).token;
        let id: u256 = hashes::note_id(*opening.channel_key, token, *opening.index).into();
        items.append((id, *opening));
    }
    let mut sorted: Array<NoteOpening> = array![];
    let mut used: Felt252Dict<bool> = Default::default();
    for _ in 0..items.len() {
        let mut best: u32 = 0;
        let mut best_id: u256 = 0;
        let mut found = false;
        let mut i: u32 = 0;
        while i < items.len() {
            let (id, _) = *items.at(i);
            if !used.get(i.into()) && (!found || id < best_id) {
                best = i;
                best_id = id;
                found = true;
            }
            i += 1;
        }
        used.insert(best.into(), true);
        let (_, opening) = *items.at(best);
        sorted.append(opening);
    }
    sorted.span()
}

/// Proof facts from the virtual OS for a run against `block` that sent `messages`.
pub fn proof_facts(block: u64, messages: Span<felt252>) -> Span<felt252> {
    let facts = ProofFacts {
        proof_version: 1,
        program_variant: VIRTUAL_SNOS,
        virtual_program_hash: 'VIRTUAL_OS_HASH',
        starknet_os_output_version: VIRTUAL_SNOS0,
        base_block_number: block,
        base_block_hash: 'BLOCK_HASH',
        starknet_os_config_hash: 'OS_CONFIG',
        message_to_l1_hashes: messages,
    };
    let mut out = array![];
    facts.serialize(ref out);
    out.span()
}

#[generate_trait]
pub impl PEnvImpl of PEnvTrait {
    fn vault(self: @PEnv) -> IPrivateVaultDispatcher {
        IPrivateVaultDispatcher { contract_address: *self.vault }
    }

    fn nav(self: @PEnv) -> IPrivateVaultNavDispatcher {
        IPrivateVaultNavDispatcher { contract_address: *self.vault }
    }

    fn ops(self: @PEnv) -> IPrivateVaultOperationsDispatcher {
        IPrivateVaultOperationsDispatcher { contract_address: *self.vault }
    }

    fn admin(self: @PEnv) -> IPrivateVaultAdminDispatcher {
        IPrivateVaultAdminDispatcher { contract_address: *self.vault }
    }

    fn shares(self: @PEnv) -> IERC20Dispatcher {
        IERC20Dispatcher { contract_address: *self.vault }
    }

    fn balance_of(self: @PEnv, token: ContractAddress, holder: ContractAddress) -> u256 {
        IERC20Dispatcher { contract_address: token }.balance_of(holder)
    }

    fn mint(self: @PEnv, token: ContractAddress, to: ContractAddress, amount: u256) {
        IMockERC20Dispatcher { contract_address: token }.mint(to, amount);
    }

    fn set_price(self: @PEnv, token: ContractAddress, price: u256) {
        IMockPriceOracleDispatcher { contract_address: *self.oracle }.set_price(token, price);
    }

    fn warp(self: @PEnv, seconds: u64) {
        start_cheat_block_timestamp_global(get_block_timestamp() + seconds);
    }

    /// Proposes `change`, waits out the timelock and executes it, as the owner.
    fn timelocked(self: @PEnv, change: ConfigChange) {
        start_cheat_caller_address(*self.vault, owner());
        self.admin().propose_change(change);
        self.warp(self.admin().timelock_delay());
        self.admin().execute_change(change);
        stop_cheat_caller_address(*self.vault);
    }

    fn fund_and_approve(self: @PEnv, who: ContractAddress, assets: u256) {
        self.mint(*self.usdc, who, assets);
        start_cheat_caller_address(*self.usdc, who);
        IERC20Dispatcher { contract_address: *self.usdc }.approve(*self.vault, assets);
        stop_cheat_caller_address(*self.usdc);
    }

    fn deposit_as(self: @PEnv, who: ContractAddress, assets: u256) -> u256 {
        self.fund_and_approve(who, assets);
        start_cheat_caller_address(*self.vault, who);
        let shares = self.vault().deposit(assets, who, 0);
        stop_cheat_caller_address(*self.vault);
        shares
    }

    fn stake_as_leader(self: @PEnv, assets: u256) -> u256 {
        self.fund_and_approve(leader(), assets);
        start_cheat_caller_address(*self.vault, leader());
        let shares = self.vault().deposit_leader_stake(assets, 0);
        stop_cheat_caller_address(*self.vault);
        shares
    }

    fn request_as(self: @PEnv, who: ContractAddress, shares: u256) -> u64 {
        start_cheat_caller_address(*self.vault, who);
        let id = self.vault().request_withdrawal(shares, who);
        stop_cheat_caller_address(*self.vault);
        id
    }

    /// Moves `amount` of `token` from the vault to the vault account, as the guardian.
    fn release(self: @PEnv, token: ContractAddress, amount: u256) {
        start_cheat_caller_address(*self.vault, guardian());
        self.ops().release_to_account(token, amount);
        stop_cheat_caller_address(*self.vault);
    }

    /// The prover's view of the latest snapshot, rebuilt from public state.
    fn token_snapshots(self: @PEnv) -> Span<TokenSnapshot> {
        let oracle = IPriceOracleDispatcher { contract_address: *self.oracle };
        let mut tokens = array![];
        for token in self.vault().tracked_tokens() {
            let decimals = openzeppelin_interfaces::erc20::IERC20MetadataDispatcher {
                contract_address: token,
            }
                .decimals();
            let scale = private_vaults::math::pow10(decimals);
            let price = if token == *self.usdc {
                scale
            } else {
                oracle.quote(token, scale, *self.usdc)
            };
            tokens
                .append(
                    TokenSnapshot {
                        token,
                        scale,
                        price,
                        vault_balance: self.balance_of(token, *self.vault),
                        account_balance: self.balance_of(token, account()),
                    },
                );
        }
        tokens.span()
    }

    fn mock_pool(self: @PEnv) -> IMockPrivacyPoolDispatcher {
        IMockPrivacyPoolDispatcher { contract_address: *self.pool }
    }

    fn reporter(self: @PEnv) -> INavReporterDispatcher {
        INavReporterDispatcher { contract_address: *self.reporter }
    }

    /// The channel from `sender()` to the vault account.
    fn channel_key(self: @PEnv) -> felt252 {
        hashes::channel_key(sender(), SENDER_KEY, account(), hashes::derive_public_key(OWNER_KEY))
    }

    fn channel_marker(self: @PEnv) -> felt252 {
        hashes::channel_marker(
            self.channel_key(), sender(), account(), hashes::derive_public_key(OWNER_KEY),
        )
    }

    /// Writes `notes` into the pool as notes to the vault account, and returns their openings.
    fn write_notes(
        self: @PEnv, notes: Span<TestNote>, tokens: Span<TokenSnapshot>,
    ) -> Span<NoteOpening> {
        let ck = self.channel_key();
        let mut next_index: Felt252Dict<u32> = Default::default();
        let mut openings = array![];
        for note in notes {
            let token = *note.token;
            let mut token_index: u32 = 0;
            let mut t: u32 = 0;
            while t < tokens.len() {
                if *tokens.at(t).token == token {
                    token_index = t;
                }
                t += 1;
            }
            let index = next_index.get(token.into());
            next_index.insert(token.into(), index + 1);
            let packed_value = if *note.encrypted {
                hashes::pack(
                    ENC_SALT, hashes::encrypt_amount(*note.amount, ENC_SALT, ck, token, index),
                )
            } else {
                hashes::pack(OPEN_NOTE_SALT, *note.amount)
            };
            let stored_token = if *note.encrypted {
                0.try_into().unwrap()
            } else {
                token
            };
            self
                .mock_pool()
                .write_note(
                    hashes::note_id(ck, token, index), Note { packed_value, token: stored_token },
                );
            openings.append(NoteOpening { sender: sender(), channel_key: ck, token_index, index });
        }
        sort_openings(openings.span(), tokens)
    }

    /// The reporter's private input for the latest snapshot with `notes` in the pool.
    fn nav_input(
        self: @PEnv, notes: Span<TestNote>, tokens: Span<TokenSnapshot>,
    ) -> NavReportInput {
        let openings = self.write_notes(notes, tokens);
        NavReportInput {
            vault: *self.vault,
            owner_private_key: OWNER_KEY,
            tokens,
            notes: openings,
            holdings_salt: HOLDINGS_SALT,
        }
    }

    /// Runs the reporter, sets the proof facts the sequencer would put on the vault's next call,
    /// and returns the report to submit.
    fn prove(self: @PEnv, input: NavReportInput) -> NavReport {
        let output = self.reporter().report_nav(input);
        let block = self.nav().latest_snapshot().block_number;
        let message = message_hash(*self.reporter, output.span());
        cheat_proof_facts(
            *self.vault, proof_facts(block, array![message].span()), CheatSpan::TargetCalls(1),
        );
        report_from_output(output.span())
    }

    /// Snapshot, prove with `notes`, and submit. Returns the new checkpoint.
    fn checkpoint_with(self: @PEnv, notes: Span<TestNote>) -> Checkpoint {
        self.nav().snapshot();
        let tokens = self.token_snapshots();
        let report = self.prove(self.nav_input(notes, tokens));
        self.nav().submit_nav(report)
    }

    fn checkpoint(self: @PEnv) -> Checkpoint {
        self.checkpoint_with(array![].span())
    }
}

/// The report a reporter's output stands for: `[vault, epoch, snapshot, nav.low, nav.high,
/// holdings, key hash]`.
pub fn report_from_output(output: Span<felt252>) -> NavReport {
    let epoch: u64 = (*output.at(1)).try_into().unwrap();
    let nav = u256 {
        low: (*output.at(3)).try_into().unwrap(), high: (*output.at(4)).try_into().unwrap(),
    };
    NavReport { epoch, nav, holdings_commitment: *output.at(5) }
}
