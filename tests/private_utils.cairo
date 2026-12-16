//! Helpers for the private vault tests: a deployed vault with stand-in pool, verifier and
//! oracle, and a way to run the real NAV program and register its fact.

use openzeppelin_interfaces::erc20::{
    IERC20Dispatcher, IERC20DispatcherTrait, IERC20MetadataDispatcherTrait,
};
use private_vaults::interfaces::price_oracle::{IPriceOracleDispatcher, IPriceOracleDispatcherTrait};
use private_vaults::interfaces::private_vault::{
    IPrivateVaultAdminDispatcher, IPrivateVaultAdminDispatcherTrait, IPrivateVaultDispatcher,
    IPrivateVaultDispatcherTrait, IPrivateVaultNavDispatcher, IPrivateVaultNavDispatcherTrait,
    IPrivateVaultOperationsDispatcher, IPrivateVaultOperationsDispatcherTrait,
};
use private_vaults::mocks::erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use private_vaults::mocks::nav_verifier::{
    IMockNavFactRegistryDispatcher, IMockNavFactRegistryDispatcherTrait,
};
use private_vaults::mocks::price_oracle::{
    IMockPriceOracleDispatcher, IMockPriceOracleDispatcherTrait,
};
use private_vaults::mocks::privacy_pool::{
    IMockPrivacyPoolDispatcher, IMockPrivacyPoolDispatcherTrait,
};
use private_vaults::nav_hash::{TokenSnapshot, fact};
use private_vaults::nav_program::{
    AbsenceProof, NavInput, NoteInput, TREE_DEPTH, hash_pair, note_commitment, nullifier_key_hash,
    nullifier_leaf, run, run_to_felts,
};
use private_vaults::types::{Checkpoint, ConfigChange, FeeConfig, Guards, NavReport};
use snforge_std::{
    start_cheat_block_timestamp_global, start_cheat_caller_address, stop_cheat_caller_address,
};
use starknet::{ContractAddress, get_block_timestamp};
use crate::utils::{
    STRK_PRICE, USDC_PRICE, WETH_PRICE, deploy, deploy_token, leader, owner, treasury,
};

pub const PROGRAM_HASH: felt252 = 'NAV_PROGRAM_HASH';
pub const NULLIFIER_KEY: felt252 = 'VAULT_NULLIFIER_KEY';
pub const HOLDINGS_SALT: felt252 = 'HOLDINGS_SALT';
pub const DAY: u64 = 86_400;
pub const START: u64 = 1_000_000;

pub fn guardian() -> ContractAddress {
    'GUARDIAN'.try_into().unwrap()
}

pub fn account() -> ContractAddress {
    'VAULT_ACCOUNT'.try_into().unwrap()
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
    pub registry: ContractAddress,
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
    let registry = deploy("MockNavFactRegistry", array![]);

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
    pool.serialize(ref calldata);
    registry.serialize(ref calldata);
    PROGRAM_HASH.serialize(ref calldata);
    nullifier_key_hash(NULLIFIER_KEY).serialize(ref calldata);
    fee_config.serialize(ref calldata);
    guards.serialize(ref calldata);
    DAY.serialize(ref calldata);
    let vault = deploy("PrivateCopyVault", calldata);

    let env = PEnv { vault, usdc, weth, strk, oracle, pool, registry };
    start_cheat_caller_address(vault, owner());
    env.admin().initialize_vault_account(account());
    stop_cheat_caller_address(vault);
    env.timelocked(ConfigChange::AddToken(weth));
    env
}

/// A note the vault account holds in the pool.
#[derive(Copy, Drop)]
pub struct TestNote {
    pub token: ContractAddress,
    pub amount: u128,
    pub salt: felt252,
}

/// `TREE_DEPTH` levels of empty-subtree hashes, starting from an empty leaf of 0.
pub fn zero_hashes() -> Array<felt252> {
    let mut zeros = array![0];
    let mut node = 0;
    for _ in 0..TREE_DEPTH {
        node = hash_pair(node, node);
        zeros.append(node);
    }
    zeros
}

/// Root of a tree with `leaves` at indices 0.. and the Merkle path of leaf `index`.
pub fn tree_path(leaves: Span<felt252>, index: u32) -> (felt252, Span<felt252>) {
    let zeros = zero_hashes();
    let mut level: Array<felt252> = leaves.into();
    let mut position = index;
    let mut path = array![];
    for depth in 0..TREE_DEPTH {
        let sibling_index = position ^ 1;
        let sibling = if sibling_index < level.len() {
            *level.at(sibling_index)
        } else {
            *zeros.at(depth)
        };
        path.append(sibling);
        let mut next = array![];
        let mut i = 0;
        while i < level.len() {
            let left = *level.at(i);
            let right = if i + 1 < level.len() {
                *level.at(i + 1)
            } else {
                *zeros.at(depth)
            };
            next.append(hash_pair(left, right));
            i += 2;
        }
        if next.is_empty() {
            next.append(*zeros.at(depth + 1));
        }
        level = next;
        position /= 2;
    }
    (*level.at(0), path.span())
}

/// An indexed nullifier tree holding only the `(0, 0)` start leaf: every nullifier is absent.
pub fn empty_nullifier_tree() -> (felt252, AbsenceProof) {
    let leaf = nullifier_leaf(0, 0);
    let (root, path) = tree_path(array![leaf].span(), 0);
    (root, AbsenceProof { value: 0, next_value: 0, leaf_index: 0, path })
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

    /// Builds the NAV program's input for the latest snapshot with `notes` in the pool.
    fn nav_input(self: @PEnv, notes: Span<TestNote>, tokens: Span<TokenSnapshot>) -> NavInput {
        let snapshot = self.nav().latest_snapshot();
        let mut commitments = array![];
        for note in notes {
            commitments.append(note_commitment(account(), *note.token, *note.amount, *note.salt));
        }
        let (note_root, _) = if commitments.is_empty() {
            (*zero_hashes().at(TREE_DEPTH), array![].span())
        } else {
            tree_path(commitments.span(), 0)
        };
        let (nullifier_root, _) = empty_nullifier_tree();
        let mut note_inputs = array![];
        let mut proofs = array![];
        let mut i: u32 = 0;
        while i < notes.len() {
            let note = notes.at(i);
            let (_, path) = tree_path(commitments.span(), i);
            let mut token_index = 0;
            let mut t = 0;
            while t < tokens.len() {
                if *tokens.at(t).token == *note.token {
                    token_index = t;
                }
                t += 1;
            }
            note_inputs
                .append(
                    NoteInput {
                        token_index,
                        amount: *note.amount,
                        salt: *note.salt,
                        leaf_index: i.into(),
                        path,
                    },
                );
            let (_, proof) = empty_nullifier_tree();
            proofs.append(proof);
            i += 1;
        }
        NavInput {
            epoch: snapshot.epoch,
            total_supply: snapshot.total_supply,
            tokens,
            owner: account(),
            nullifier_key: NULLIFIER_KEY,
            note_root,
            nullifier_root,
            notes: note_inputs.span(),
            absence_proofs: proofs.span(),
            holdings_salt: HOLDINGS_SALT,
        }
    }

    /// Runs the program, registers its fact and root, and returns the report to submit.
    fn prove(self: @PEnv, input: NavInput) -> NavReport {
        let output = run(input.clone_shallow());
        let felts = run_to_felts(input);
        IMockNavFactRegistryDispatcher { contract_address: *self.registry }
            .register_fact(fact(PROGRAM_HASH, felts.span()));
        IMockPrivacyPoolDispatcher { contract_address: *self.pool }.add_root(output.pool_root);
        NavReport {
            epoch: output.epoch,
            pool_root: output.pool_root,
            nav: output.nav,
            holdings_commitment: output.holdings_commitment,
        }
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

/// Copies a `NavInput`; its spans share storage, so this is cheap.
#[generate_trait]
pub impl NavInputCloneImpl of NavInputCloneTrait {
    fn clone_shallow(self: @NavInput) -> NavInput {
        let mut notes = array![];
        for note in *self.notes {
            notes
                .append(
                    NoteInput {
                        token_index: *note.token_index,
                        amount: *note.amount,
                        salt: *note.salt,
                        leaf_index: *note.leaf_index,
                        path: *note.path,
                    },
                );
        }
        let mut proofs = array![];
        for proof in *self.absence_proofs {
            proofs
                .append(
                    AbsenceProof {
                        value: *proof.value,
                        next_value: *proof.next_value,
                        leaf_index: *proof.leaf_index,
                        path: *proof.path,
                    },
                );
        }
        NavInput {
            epoch: *self.epoch,
            total_supply: *self.total_supply,
            tokens: *self.tokens,
            owner: *self.owner,
            nullifier_key: *self.nullifier_key,
            note_root: *self.note_root,
            nullifier_root: *self.nullifier_root,
            notes: notes.span(),
            absence_proofs: proofs.span(),
            holdings_salt: *self.holdings_salt,
        }
    }
}
