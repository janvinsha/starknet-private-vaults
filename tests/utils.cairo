//! A full local deployment for tests: tokens, a Pragma stand-in, the mock STRK20 pool and shadow
//! anonymizer, the real trade guard, NAV reporter and factory, a DEX, and a vault created through
//! the factory by a leader whose account signs like a wallet.

use core::num::traits::Zero;
use core::dict::{Felt252Dict, Felt252DictTrait};
use openzeppelin_interfaces::erc20::{
    IERC20Dispatcher, IERC20DispatcherTrait, IERC20MetadataDispatcher,
    IERC20MetadataDispatcherTrait,
};
use private_vaults::approval::{actions_hash, approval_hash};
use private_vaults::interfaces::factory::{
    CreateVaultParams, FactoryConfig, IVaultFactoryDispatcher, IVaultFactoryDispatcherTrait,
};
use private_vaults::interfaces::nav_reporter::{
    INavReporterDispatcher, INavReporterDispatcherTrait, NavReportInput, NoteOpening,
};
use private_vaults::interfaces::pragma::PragmaPricesResponse;
use private_vaults::interfaces::private_vault::{
    IPoolSignerDispatcher, IPrivateVaultDispatcher, IPrivateVaultDispatcherTrait,
    IPrivateVaultNavDispatcher, IPrivateVaultNavDispatcherTrait, IPrivateVaultOperationsDispatcher,
};
use private_vaults::mocks::erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use private_vaults::mocks::pragma::{IMockPragmaDispatcher, IMockPragmaDispatcherTrait};
use private_vaults::mocks::privacy_pool::{
    IMockPrivacyPoolDispatcher, IMockPrivacyPoolDispatcherTrait,
};
use private_vaults::nav_hash::{TokenSnapshot, nullifier_key_hash};
use private_vaults::prices::{OracleConfig, TokenFeed};
use private_vaults::private_vault::PrivateVault::{GUARDIAN_ALONE, JOINT, LEADER_ALONE};
use private_vaults::strk20::actions::{
    ClientAction, ComputeAndInvokeInput, CreateEncNoteInput, CreateOpenNoteInput, DepositInput,
    OpenChannelInput, SetViewingKeyInput, UseNoteInput, WithdrawInput, identity_key,
};
use private_vaults::strk20::hashes;
use private_vaults::strk20::proof_facts::{ProofFacts, VIRTUAL_SNOS, VIRTUAL_SNOS0, message_hash};
use private_vaults::strk20::shadow::{
    CollectPolicy, IShadowAccountAnonymizerDispatcher, IShadowAccountAnonymizerDispatcherTrait,
    OpenNote, partial_commitment,
};
use private_vaults::types::{Checkpoint, FeeConfig, Guards, NavReport};
use snforge_std::signature::KeyPairTrait;
use snforge_std::signature::stark_curve::{StarkCurveKeyPairImpl, StarkCurveSignerImpl};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, cheat_proof_facts, declare,
    start_cheat_block_timestamp_global, start_cheat_caller_address, stop_cheat_caller_address,
};
use starknet::account::Call;
use starknet::{ContractAddress, SyscallResultTrait, get_block_timestamp, get_tx_info};

pub const ONE_USDC: u256 = 1_000_000;
pub const ONE_ETH: u256 = 1_000_000_000_000_000_000;
pub const DAY: u64 = 86_400;
pub const START: u64 = 1_000_000;
/// The vault's pool private key, which the leader and guardian both hold.
pub const POOL_KEY: felt252 = 0x5eed_0f_7e57_ac_c0;
pub const LEADER_SECRET: felt252 = 0x1eade4;
pub const GUARDIAN_SECRET: felt252 = 0x6a4d1a;
pub const HOLDINGS_SALT: felt252 = 'HOLDINGS_SALT';
pub const DAPP: felt252 = 'VEILFUND';
pub const ENC_SALT: u128 = 77;
pub const PRAGMA_DECIMALS: u32 = 8;
pub const USDC_USD: u128 = 100_000_000; // $1
pub const ETH_USD: u128 = 300_000_000_000; // $3,000
pub const STRK_USD: u128 = 50_000_000; // $0.50
pub const DEX_HAIRCUT_BPS: u16 = 30;
pub const GUARD_SLIPPAGE_BPS: u16 = 100;

pub fn alice() -> ContractAddress {
    'ALICE'.try_into().unwrap()
}

pub fn bob() -> ContractAddress {
    'BOB'.try_into().unwrap()
}

pub fn factory_owner() -> ContractAddress {
    'FACTORY_OWNER'.try_into().unwrap()
}

pub fn stranger() -> ContractAddress {
    'STRANGER'.try_into().unwrap()
}

pub fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let class = declare(name).unwrap_syscall().contract_class();
    let (address, _) = class.deploy(@calldata).unwrap_syscall();
    address
}

pub fn deploy_token(name: ByteArray, symbol: ByteArray, decimals: u8) -> ContractAddress {
    let mut calldata = array![];
    name.serialize(ref calldata);
    symbol.serialize(ref calldata);
    decimals.serialize(ref calldata);
    deploy("MockERC20", calldata)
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
        max_trade_bps: 5_000,
        max_slippage_bps: 100,
    }
}

pub fn no_fees() -> FeeConfig {
    FeeConfig { entry_fee_bps: 0, exit_fee_bps: 0, management_fee_bps: 0 }
}

pub fn price(usd: u128) -> PragmaPricesResponse {
    PragmaPricesResponse {
        price: usd,
        decimals: PRAGMA_DECIMALS,
        last_updated_timestamp: get_block_timestamp(),
        num_sources_aggregated: 5,
        expiration_timestamp: Option::None,
    }
}

/// A note the vault holds, as a test tracks it.
#[derive(Copy, Drop, Debug)]
pub struct HeldNote {
    pub token: ContractAddress,
    pub index: u32,
    pub amount: u128,
}

#[derive(Copy, Drop)]
pub struct Env {
    pub vault: ContractAddress,
    pub factory: ContractAddress,
    pub leader: ContractAddress,
    pub guardian: ContractAddress,
    pub usdc: ContractAddress,
    pub weth: ContractAddress,
    pub strk: ContractAddress,
    pub pragma: ContractAddress,
    pub pool: ContractAddress,
    pub anonymizer: ContractAddress,
    pub guard: ContractAddress,
    pub reporter: ContractAddress,
    pub dex: ContractAddress,
}

pub fn oracle_config(pragma: ContractAddress) -> OracleConfig {
    OracleConfig { pragma, max_staleness: 3_600, min_sources: 3 }
}

pub fn setup() -> Env {
    setup_with(no_fees(), default_guards())
}

/// Deploys everything and creates a USDC vault that may hold WETH and STRK.
pub fn setup_with(fee_config: FeeConfig, guards: Guards) -> Env {
    let env = deploy_infrastructure();
    let vault = env.create_vault(env.leader, fee_config, guards, 'SALT');
    Env { vault, ..env }
}

pub fn deploy_infrastructure() -> Env {
    start_cheat_block_timestamp_global(START);
    let usdc = deploy_token("USD Coin", "USDC", 6);
    let weth = deploy_token("Wrapped Ether", "WETH", 18);
    let strk = deploy_token("Starknet Token", "STRK", 18);
    let pragma = deploy("MockPragma", array![]);
    let oracle = oracle_config(pragma);
    let feeds = array![
        TokenFeed { token: usdc, pair_id: 'USDC/USD' },
        TokenFeed { token: weth, pair_id: 'ETH/USD' },
        TokenFeed { token: strk, pair_id: 'STRK/USD' },
    ]
        .span();

    let pool = deploy("MockPrivacyPool", array![1]);
    let shadow_class = *declare("MockShadowAccount").unwrap_syscall().contract_class();
    let anonymizer = deploy(
        "MockShadowAnonymizer", array![pool.into(), shadow_class.class_hash.into()],
    );
    let mut calldata = array![];
    oracle.serialize(ref calldata);
    feeds.serialize(ref calldata);
    GUARD_SLIPPAGE_BPS.serialize(ref calldata);
    let guard = deploy("TradeGuard", calldata);
    let reporter = deploy("NavReporter", array![pool.into()]);
    let mut calldata = array![];
    oracle.serialize(ref calldata);
    feeds.serialize(ref calldata);
    DEX_HAIRCUT_BPS.serialize(ref calldata);
    let dex = deploy("MockDex", calldata);

    let leader = deploy(
        "MockAccount", array![KeyPairTrait::from_secret_key(LEADER_SECRET).public_key],
    );
    let guardian = deploy(
        "MockAccount", array![KeyPairTrait::from_secret_key(GUARDIAN_SECRET).public_key],
    );

    let vault_class = *declare("PrivateVault").unwrap_syscall().contract_class();
    let config = FactoryConfig {
        vault_class_hash: vault_class.class_hash,
        pool,
        anonymizer,
        trade_guard: guard,
        nav_reporter: reporter,
        oracle,
        routers: array![dex].span(),
        tokens: feeds,
        owner: factory_owner(),
        guardian,
        nav_verifier: Zero::zero(),
    };
    let mut calldata = array![];
    config.serialize(ref calldata);
    let factory = deploy("VaultFactory", calldata);

    let env = Env {
        vault: 0.try_into().unwrap(),
        factory,
        leader,
        guardian,
        usdc,
        weth,
        strk,
        pragma,
        pool,
        anonymizer,
        guard,
        reporter,
        dex,
    };
    env.refresh_prices();
    env
}

#[generate_trait]
pub impl EnvImpl of EnvTrait {
    fn vault(self: @Env) -> IPrivateVaultDispatcher {
        IPrivateVaultDispatcher { contract_address: *self.vault }
    }

    fn nav(self: @Env) -> IPrivateVaultNavDispatcher {
        IPrivateVaultNavDispatcher { contract_address: *self.vault }
    }

    fn ops(self: @Env) -> IPrivateVaultOperationsDispatcher {
        IPrivateVaultOperationsDispatcher { contract_address: *self.vault }
    }

    fn signer(self: @Env) -> IPoolSignerDispatcher {
        IPoolSignerDispatcher { contract_address: *self.vault }
    }

    fn factory(self: @Env) -> IVaultFactoryDispatcher {
        IVaultFactoryDispatcher { contract_address: *self.factory }
    }

    fn shares(self: @Env) -> IERC20Dispatcher {
        IERC20Dispatcher { contract_address: *self.vault }
    }

    fn mock_pool(self: @Env) -> IMockPrivacyPoolDispatcher {
        IMockPrivacyPoolDispatcher { contract_address: *self.pool }
    }

    fn reporter(self: @Env) -> INavReporterDispatcher {
        INavReporterDispatcher { contract_address: *self.reporter }
    }

    fn create_vault(
        self: @Env, leader: ContractAddress, fee_config: FeeConfig, guards: Guards, salt: felt252,
    ) -> ContractAddress {
        let params = CreateVaultParams {
            name: "Veilfund ETH Momentum",
            symbol: "vfETH",
            asset: *self.usdc,
            tokens: array![*self.weth, *self.strk].span(),
            nullifier_key_hash: nullifier_key_hash(POOL_KEY),
            fee_config,
            guards,
            salt,
        };
        start_cheat_caller_address(*self.factory, leader);
        let vault = self.factory().create_vault(params);
        stop_cheat_caller_address(*self.factory);
        vault
    }

    fn balance_of(self: @Env, token: ContractAddress, holder: ContractAddress) -> u256 {
        IERC20Dispatcher { contract_address: token }.balance_of(holder)
    }

    fn mint(self: @Env, token: ContractAddress, to: ContractAddress, amount: u256) {
        IMockERC20Dispatcher { contract_address: token }.mint(to, amount);
    }

    fn set_eth_price(self: @Env, usd: u128) {
        IMockPragmaDispatcher { contract_address: *self.pragma }
            .set_response('ETH/USD', price(usd));
    }

    /// Republishes every price at the current time.
    fn refresh_prices(self: @Env) {
        let pragma = IMockPragmaDispatcher { contract_address: *self.pragma };
        pragma.set_response('USDC/USD', price(USDC_USD));
        pragma.set_response('ETH/USD', price(ETH_USD));
        pragma.set_response('STRK/USD', price(STRK_USD));
    }

    fn warp(self: @Env, seconds: u64) {
        start_cheat_block_timestamp_global(get_block_timestamp() + seconds);
        self.refresh_prices();
    }

    fn deposit_as(self: @Env, who: ContractAddress, assets: u256) -> u256 {
        self.mint(*self.usdc, who, assets);
        start_cheat_caller_address(*self.usdc, who);
        IERC20Dispatcher { contract_address: *self.usdc }.approve(*self.vault, assets);
        stop_cheat_caller_address(*self.usdc);
        start_cheat_caller_address(*self.vault, who);
        let shares = self.vault().deposit(assets, who, 0);
        stop_cheat_caller_address(*self.vault);
        shares
    }

    fn stake_as_leader(self: @Env, assets: u256) -> u256 {
        let leader = *self.leader;
        self.mint(*self.usdc, leader, assets);
        start_cheat_caller_address(*self.usdc, leader);
        IERC20Dispatcher { contract_address: *self.usdc }.approve(*self.vault, assets);
        stop_cheat_caller_address(*self.usdc);
        start_cheat_caller_address(*self.vault, leader);
        let shares = self.vault().deposit_leader_stake(assets, 0);
        stop_cheat_caller_address(*self.vault);
        shares
    }

    fn request_as(self: @Env, who: ContractAddress, shares: u256) -> u64 {
        start_cheat_caller_address(*self.vault, who);
        let id = self.vault().request_withdrawal(shares, who);
        stop_cheat_caller_address(*self.vault);
        id
    }

    // Pool transactions, as the leader's and guardian's apps build them.

    fn public_key(self: @Env) -> felt252 {
        hashes::derive_public_key(POOL_KEY)
    }

    /// The vault's channel to itself, where all its notes live.
    fn own_channel(self: @Env) -> felt252 {
        hashes::channel_key(*self.vault, POOL_KEY, *self.vault, self.public_key())
    }

    fn encode(self: @Env, actions: Span<ClientAction>) -> Array<felt252> {
        let mut encoded = array![];
        actions.serialize(ref encoded);
        encoded
    }

    fn approval(
        self: @Env, signer: ContractAddress, actions: Span<ClientAction>, expires: u64,
    ) -> felt252 {
        approval_hash(
            get_tx_info().chain_id,
            signer,
            *self.vault,
            actions_hash(self.encode(actions).span()),
            expires,
        )
    }

    fn sign_as(
        self: @Env,
        secret: felt252,
        signer: ContractAddress,
        actions: Span<ClientAction>,
        expires: u64,
        ref signature: Array<felt252>,
    ) {
        let (r, s) = KeyPairTrait::from_secret_key(secret)
            .sign(self.approval(signer, actions, expires))
            .unwrap();
        signature.append(2);
        signature.append(r);
        signature.append(s);
    }

    /// `[kind, expires, ...]` with the signatures `kind` needs.
    fn signature(self: @Env, kind: felt252, actions: Span<ClientAction>) -> Span<felt252> {
        let expires = get_block_timestamp() + 600;
        let mut signature = array![kind, expires.into()];
        if kind == JOINT || kind == LEADER_ALONE {
            self.sign_as(LEADER_SECRET, *self.leader, actions, expires, ref signature);
        }
        if kind == JOINT || kind == GUARDIAN_ALONE {
            self.sign_as(GUARDIAN_SECRET, *self.guardian, actions, expires, ref signature);
        }
        signature.span()
    }

    /// The single call the pool hands the vault to approve.
    fn pool_calls(self: @Env, actions: Span<ClientAction>) -> Span<Call> {
        let mut calldata = array![(*self.vault).into(), POOL_KEY];
        calldata.append_span(self.encode(actions).span());
        array![
            Call {
                to: *self.pool, selector: selector!("compile_actions"), calldata: calldata.span()
            }
        ]
            .span()
    }

    fn run(self: @Env, kind: felt252, actions: Span<ClientAction>) {
        self
            .mock_pool()
            .execute_client(*self.vault, POOL_KEY, actions, self.signature(kind, actions));
    }

    /// Registers the vault's key with the pool and opens its channel to itself.
    fn register(self: @Env) {
        self
            .run(
                JOINT,
                array![
                    ClientAction::SetViewingKey(SetViewingKeyInput { random: 'VK' }),
                    ClientAction::OpenChannel(
                        OpenChannelInput {
                            recipient_addr: *self.vault, index: 0, random: 'CH', salt: 'CH_SALT',
                        },
                    ),
                ]
                    .span(),
            );
    }

    fn enc_note(self: @Env, token: ContractAddress, amount: u128, index: u32) -> ClientAction {
        ClientAction::CreateEncNote(
            CreateEncNoteInput {
                recipient_addr: *self.vault,
                recipient_public_key: self.public_key(),
                token,
                amount,
                index,
                salt: ENC_SALT,
            },
        )
    }

    fn use_note(self: @Env, note: HeldNote) -> ClientAction {
        ClientAction::UseNote(
            UseNoteInput { channel_key: self.own_channel(), token: note.token, index: note.index },
        )
    }

    /// Shields `amount` of the vault's public `token` into a new note at `index`.
    fn shield(self: @Env, token: ContractAddress, amount: u128, index: u32) -> HeldNote {
        self
            .run(
                JOINT,
                array![
                    ClientAction::Deposit(DepositInput { token, amount }),
                    self.enc_note(token, amount, index),
                ]
                    .span(),
            );
        HeldNote { token, index, amount }
    }

    /// Spends `note` and unshields `amount` of it to the vault's public balance, keeping the
    /// change in a note at `change_index`.
    fn unshield(self: @Env, kind: felt252, note: HeldNote, amount: u128, change_index: u32) {
        let mut actions = array![
            self.use_note(note),
            ClientAction::Withdraw(
                WithdrawInput { to_addr: *self.vault, token: note.token, amount, random: 'W' },
            ),
        ];
        if note.amount > amount {
            actions.append(self.enc_note(note.token, note.amount - amount, change_index));
        }
        self.run(kind, actions.span());
    }

    /// The fresh shadow account for `nonce`.
    fn shadow(self: @Env, nonce: u64) -> ContractAddress {
        let partial = partial_commitment(
            identity_key(*self.vault, POOL_KEY, *self.anonymizer), DAPP,
        );
        let infos = IShadowAccountAnonymizerDispatcher { contract_address: *self.anonymizer }
            .get_shadow_accounts(partial, nonce, nonce + 1, false);
        *infos.at(0).address
    }

    /// The calls the shadow account runs to sell `amount_in` on the DEX.
    fn swap_calls(
        self: @Env,
        token_in: ContractAddress,
        token_out: ContractAddress,
        amount_in: u256,
        min_out: u256,
    ) -> Array<Call> {
        let mut begin = array![];
        (token_in, token_out).serialize(ref begin);
        let mut approve = array![(*self.dex).into()];
        amount_in.serialize(ref approve);
        let mut swap = array![];
        (token_in, token_out, amount_in, min_out).serialize(ref swap);
        let mut end = array![];
        min_out.serialize(ref end);
        array![
            Call { to: *self.guard, selector: selector!("begin"), calldata: begin.span() },
            Call { to: token_in, selector: selector!("approve"), calldata: approve.span() },
            Call { to: *self.dex, selector: selector!("swap"), calldata: swap.span() },
            Call { to: *self.guard, selector: selector!("end"), calldata: end.span() },
        ]
    }

    /// The open note a trade collects `token_out` into.
    fn open_note(self: @Env, token_out: ContractAddress, out_index: u32) -> OpenNote {
        OpenNote {
            note_id: hashes::note_id(self.own_channel(), token_out, out_index),
            token: token_out,
            collect_policy: CollectPolicy::All,
        }
    }

    /// A trade: spend `note`, send `amount_in` to `to` (the fresh shadow account), run `calls`
    /// there, keep the change at `change_index`, and collect into `notes`, after creating an
    /// open note for `token_out` at `out_index`.
    fn trade_actions_with(
        self: @Env,
        note: HeldNote,
        amount_in: u128,
        token_out: ContractAddress,
        change_index: u32,
        out_index: u32,
        nonce: u64,
        to: ContractAddress,
        calls: Array<Call>,
        notes: Span<OpenNote>,
    ) -> Array<ClientAction> {
        let mut invoke = array![];
        (calls, notes).serialize(ref invoke);
        let mut actions = array![
            self.use_note(note),
            ClientAction::CreateOpenNote(
                CreateOpenNoteInput {
                    recipient_addr: *self.vault,
                    recipient_public_key: self.public_key(),
                    token: token_out,
                    index: out_index,
                    random: 'OPEN',
                },
            ),
            ClientAction::Withdraw(
                WithdrawInput { to_addr: to, token: note.token, amount: amount_in, random: 'T' },
            ),
            ClientAction::ComputeAndInvoke(
                ComputeAndInvokeInput {
                    contract_address: *self.anonymizer,
                    compute_additional_data: array![DAPP, nonce.into()].span(),
                    invoke_additional_data: invoke.span(),
                },
            ),
        ];
        if note.amount > amount_in {
            actions.append(self.enc_note(note.token, note.amount - amount_in, change_index));
        }
        actions
    }

    fn trade_actions(
        self: @Env,
        note: HeldNote,
        amount_in: u128,
        token_out: ContractAddress,
        min_out: u256,
        change_index: u32,
        out_index: u32,
        nonce: u64,
    ) -> Array<ClientAction> {
        let calls = self.swap_calls(note.token, token_out, amount_in.into(), min_out);
        self
            .trade_actions_with(
                note,
                amount_in,
                token_out,
                change_index,
                out_index,
                nonce,
                self.shadow(nonce),
                calls,
                array![self.open_note(token_out, out_index)].span(),
            )
    }

    fn trade(
        self: @Env,
        note: HeldNote,
        amount_in: u128,
        token_out: ContractAddress,
        min_out: u256,
        change_index: u32,
        out_index: u32,
        nonce: u64,
    ) {
        let actions = self
            .trade_actions(note, amount_in, token_out, min_out, change_index, out_index, nonce);
        self.run(JOINT, actions.span());
    }

    // NAV.

    /// The prover's view of the latest snapshot, rebuilt from public state.
    fn token_snapshots(self: @Env) -> Span<TokenSnapshot> {
        let vault = self.vault();
        let usdc = *self.usdc;
        let mut tokens = array![];
        for token in vault.tracked_tokens() {
            let decimals = IERC20MetadataDispatcher { contract_address: token }.decimals();
            let scale = private_vaults::math::pow10(decimals);
            tokens
                .append(
                    TokenSnapshot {
                        token,
                        scale,
                        price: if token == usdc {
                            scale
                        } else {
                            vault.quote(token, scale)
                        },
                        vault_balance: self.balance_of(token, *self.vault),
                    },
                );
        }
        tokens.span()
    }

    /// Openings for `notes`, which must all be on the vault's own channel.
    fn openings(
        self: @Env, notes: Span<HeldNote>, tokens: Span<TokenSnapshot>,
    ) -> Span<NoteOpening> {
        let ck = self.own_channel();
        let mut openings = array![];
        for note in notes {
            let mut token_index = 0;
            let mut t = 0;
            while t < tokens.len() {
                if *tokens.at(t).token == *note.token {
                    token_index = t;
                }
                t += 1;
            }
            openings
                .append(
                    NoteOpening {
                        sender: *self.vault, channel_key: ck, token_index, index: *note.index,
                    },
                );
        }
        sort_openings(openings.span(), tokens)
    }

    fn nav_input(self: @Env, notes: Span<HeldNote>) -> NavReportInput {
        let tokens = self.token_snapshots();
        NavReportInput {
            vault: *self.vault,
            owner_private_key: POOL_KEY,
            tokens,
            notes: self.openings(notes, tokens),
            holdings_salt: HOLDINGS_SALT,
        }
    }

    /// Runs the reporter, sets the proof facts the sequencer would put on the vault's next call,
    /// and returns the report to submit.
    fn prove(self: @Env, input: NavReportInput) -> NavReport {
        let output = self.reporter().report_nav(input);
        let block = self.nav().latest_snapshot().block_number;
        let message = message_hash(*self.reporter, output.span());
        cheat_proof_facts(
            *self.vault, proof_facts(block, array![message].span()), CheatSpan::TargetCalls(1),
        );
        report_from_output(output.span())
    }

    /// Snapshot, prove with `notes`, and submit. Returns the new checkpoint.
    fn checkpoint_with(self: @Env, notes: Span<HeldNote>) -> Checkpoint {
        self.nav().snapshot();
        let report = self.prove(self.nav_input(notes));
        self.nav().submit_nav(report)
    }

    /// A vault with the leader's stake and Alice's deposit shielded into one USDC note, its NAV
    /// proven, and trading allowed. Returns the note.
    fn ready_to_trade(self: @Env) -> HeldNote {
        self.stake_as_leader(1_000 * ONE_USDC);
        self.deposit_as(alice(), 9_000 * ONE_USDC);
        self.register();
        let note = self.shield(*self.usdc, (10_000 * ONE_USDC).try_into().unwrap(), 0);
        self.checkpoint_with(array![note].span());
        note
    }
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

/// The report a reporter's output stands for: `[vault, epoch, snapshot, nav.low, nav.high,
/// holdings, key hash]`.
pub fn report_from_output(output: Span<felt252>) -> NavReport {
    let epoch: u64 = (*output.at(1)).try_into().unwrap();
    let nav = u256 {
        low: (*output.at(3)).try_into().unwrap(), high: (*output.at(4)).try_into().unwrap(),
    };
    NavReport { epoch, nav, holdings_commitment: *output.at(5) }
}
