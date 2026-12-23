use starknet::ContractAddress;
use starknet::account::Call;
use crate::prices::{OracleConfig, TokenFeed};
use crate::types::{
    Checkpoint, FeeConfig, Guards, NavReport, NavSnapshot, TokenAmount, TrackRecord,
    WithdrawalRequest,
};

/// Everything a vault is created with. Nothing here changes after creation.
#[derive(Drop, Debug, Serde)]
pub struct VaultConfig {
    pub name: ByteArray,
    pub symbol: ByteArray,
    /// The token deposits and withdrawals are valued in. Must be the first of `tokens`.
    pub asset: ContractAddress,
    /// Every token the vault may hold, the asset first, with its Pragma pair.
    pub tokens: Span<TokenFeed>,
    /// Trades the vault's money and earns its fees.
    pub leader: ContractAddress,
    /// The factory that created the vault. It names the guardian, who co-signs every pool
    /// action with the leader; the vault asks it each time.
    pub factory: ContractAddress,
    /// Hash of the vault's pool private key: `nav_hash::nullifier_key_hash(key)`.
    pub nullifier_key_hash: felt252,
    pub fee_config: FeeConfig,
    pub guards: Guards,
    /// Shared infrastructure, set by the factory.
    pub pool: ContractAddress,
    pub anonymizer: ContractAddress,
    pub trade_guard: ContractAddress,
    pub nav_reporter: ContractAddress,
    pub oracle: OracleConfig,
    /// DEX routers a trade may call.
    pub routers: Span<ContractAddress>,
}

/// Shares, deposits and withdrawals.
#[starknet::interface]
pub trait IPrivateVault<TState> {
    /// Deposits `assets` of the base asset and mints shares to `receiver`, priced at the latest
    /// proven NAV. Reverts if fewer than `min_shares` would be minted.
    fn deposit(ref self: TState, assets: u256, receiver: ContractAddress, min_shares: u256) -> u256;
    /// Like `deposit`, for the leader, and the shares are locked as first-loss stake.
    fn deposit_leader_stake(ref self: TState, assets: u256, min_shares: u256) -> u256;
    /// Locks `shares` with the vault and queues a withdrawal, paid at a NAV proven after now.
    fn request_withdrawal(ref self: TState, shares: u256, receiver: ContractAddress) -> u64;
    fn cancel_withdrawal(ref self: TState, request_id: u64);
    /// Anyone can turn the vault into an in-kind vault once a withdrawal has waited longer than
    /// the escape delay.
    fn trigger_escape(ref self: TState, request_id: u64);
    /// In escape mode, burns `shares` for their pro-rata slice of every public balance.
    fn redeem_in_kind(
        ref self: TState, shares: u256, receiver: ContractAddress,
    ) -> Array<TokenAmount>;
    fn accrue_management_fee(ref self: TState) -> u256;

    fn asset(self: @TState) -> ContractAddress;
    fn leader(self: @TState) -> ContractAddress;
    /// The factory's guardian, which co-signs pool actions with the leader.
    fn guardian(self: @TState) -> ContractAddress;
    fn factory(self: @TState) -> ContractAddress;
    fn fee_config(self: @TState) -> FeeConfig;
    fn guards(self: @TState) -> Guards;
    fn tracked_tokens(self: @TState) -> Array<ContractAddress>;
    fn is_token_allowed(self: @TState, token: ContractAddress) -> bool;
    fn routers(self: @TState) -> Array<ContractAddress>;
    fn infrastructure(
        self: @TState,
    ) -> (ContractAddress, ContractAddress, ContractAddress, ContractAddress);
    fn oracle(self: @TState) -> OracleConfig;
    fn leader_locked_shares(self: @TState) -> u256;
    fn withdrawal(self: @TState, request_id: u64) -> WithdrawalRequest;
    fn withdrawal_count(self: @TState) -> u64;
    /// The latest proven NAV, in base asset.
    fn total_assets(self: @TState) -> u256;
    fn preview_deposit(self: @TState, assets: u256) -> u256;
    fn preview_withdrawal(self: @TState, shares: u256) -> u256;
    /// Value of `amount` of `token` in base asset, at Pragma's price.
    fn quote(self: @TState, token: ContractAddress, amount: u256) -> u256;
    fn is_trading_allowed(self: @TState) -> bool;
    fn is_trading_halted(self: @TState) -> bool;
    fn is_escape_mode(self: @TState) -> bool;
    fn is_nav_fresh(self: @TState) -> bool;
}

/// Proven NAV and the public track record.
#[starknet::interface]
pub trait IPrivateVaultNav<TState> {
    /// Opens an epoch: records supply, prices and public balances for the NAV proof to read.
    fn snapshot(ref self: TState) -> NavSnapshot;
    /// Accepts the NAV of the latest snapshot, if this transaction carries a proof of the NAV
    /// reporter's run that outputs exactly this report.
    fn submit_nav(ref self: TState, report: NavReport) -> Checkpoint;
    fn expected_nav_output(self: @TState, report: NavReport) -> Array<felt252>;
    fn latest_snapshot(self: @TState) -> NavSnapshot;
    fn latest_checkpoint(self: @TState) -> Checkpoint;
    fn checkpoint_count(self: @TState) -> u64;
    fn checkpoints(self: @TState, from: u64, count: u64) -> Array<Checkpoint>;
    fn track_record(self: @TState) -> TrackRecord;
    fn nav_reporter(self: @TState) -> ContractAddress;
    fn nullifier_key_hash(self: @TState) -> felt252;
}

/// Paying withdrawals and the escape hatch.
#[starknet::interface]
pub trait IPrivateVaultOperations<TState> {
    /// Pays a withdrawal from the vault's public balances, at the latest NAV, or at the opening
    /// price before the first proven NAV. The payout's value at Pragma's prices must cover what is
    /// owed, and exceed it by at most the payout tolerance. The request's owner or receiver, the
    /// leader or the guardian may call it, so nobody has to wait for a service to pay out.
    fn fulfill_withdrawal(ref self: TState, request_id: u64, payouts: Span<TokenAmount>);
    /// In escape mode, opens in-kind redemption once every note is back in public balances.
    fn confirm_unshield_complete(ref self: TState);
}

/// How the STRK20 pool asks the vault to approve an action. See `private_vault.cairo`.
#[starknet::interface]
pub trait IPoolSigner<TState> {
    /// Returns `VALID` if the vault approves `calls`, and panics with the reason otherwise.
    fn is_custom_signature_valid(
        self: @TState, calls: Span<Call>, additional_data: Span<felt252>, signature: Span<felt252>,
    ) -> felt252;
    /// Always 0: the vault never approves a bare hash, so the pool's fallback paths can't skip
    /// the policy.
    fn is_valid_signature(self: @TState, hash: felt252, signature: Array<felt252>) -> felt252;
    fn supports_interface(self: @TState, interface_id: felt252) -> bool;
}
