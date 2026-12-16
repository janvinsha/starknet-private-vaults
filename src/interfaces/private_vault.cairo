use starknet::ContractAddress;
use crate::types::{
    Checkpoint, ConfigChange, FeeConfig, Guards, NavReport, NavSnapshot, TokenAmount, TrackRecord,
    WithdrawalRequest,
};

/// Depositor-facing entry points and views of a private vault.
///
/// Holdings live as STRK20 notes the chain cannot read, so shares are priced at the last
/// proven NAV per share, not from balances. Withdrawals are requests that the guardian fills
/// once a newer NAV is proven, with an escape hatch if it never does.
#[starknet::interface]
pub trait IPrivateVault<TState> {
    /// Deposits `assets` of the base asset and mints shares to `receiver` at the last proven
    /// NAV per share. Reverts if that NAV is stale, a cap would be exceeded, or fewer than
    /// `min_shares` would be minted.
    fn deposit(ref self: TState, assets: u256, receiver: ContractAddress, min_shares: u256) -> u256;

    /// Deposits as the leader's first-loss stake. Shares minted here stay locked while the
    /// caller is the leader.
    fn deposit_leader_stake(ref self: TState, assets: u256, min_shares: u256) -> u256;

    /// Escrows `shares` from the caller and queues a withdrawal to `receiver`. Returns the
    /// request id. Always available, including while paused.
    fn request_withdrawal(ref self: TState, shares: u256, receiver: ContractAddress) -> u64;

    /// Returns a pending request's escrowed shares to its owner.
    fn cancel_withdrawal(ref self: TState, request_id: u64);

    /// Starts the escape hatch once a withdrawal request has waited longer than the escape
    /// delay. Callable by anyone.
    fn trigger_escape(ref self: TState, request_id: u64);

    /// In escape mode, burns `shares` and pays `receiver` a pro-rata slice of every token the
    /// vault holds publicly, in kind.
    fn redeem_in_kind(
        ref self: TState, shares: u256, receiver: ContractAddress,
    ) -> Array<TokenAmount>;

    /// Mints any management fee owed to the treasury and returns the shares minted.
    fn accrue_management_fee(ref self: TState) -> u256;

    fn asset(self: @TState) -> ContractAddress;
    fn leader(self: @TState) -> ContractAddress;
    fn guardian(self: @TState) -> ContractAddress;
    fn treasury(self: @TState) -> ContractAddress;
    fn vault_account(self: @TState) -> ContractAddress;
    fn price_oracle(self: @TState) -> ContractAddress;
    fn fee_config(self: @TState) -> FeeConfig;
    fn guards(self: @TState) -> Guards;
    fn tracked_tokens(self: @TState) -> Array<ContractAddress>;
    fn is_token_allowed(self: @TState, token: ContractAddress) -> bool;
    fn leader_locked_shares(self: @TState) -> u256;
    fn withdrawal(self: @TState, request_id: u64) -> WithdrawalRequest;
    fn withdrawal_count(self: @TState) -> u64;

    /// Last proven NAV, or zero before the first proof.
    fn total_assets(self: @TState) -> u256;

    /// Shares a deposit of `assets` would mint right now, after the entry fee.
    fn preview_deposit(self: @TState, assets: u256) -> u256;

    /// Base-asset value owed for `shares` at the last proven NAV, after the exit fee.
    fn preview_withdrawal(self: @TState, shares: u256) -> u256;

    /// Whether the vault account may trade: not paused, not halted by the loss stop, not in
    /// escape mode, holding a fresh proven NAV and a large enough leader stake.
    fn is_trading_allowed(self: @TState) -> bool;
    fn is_trading_halted(self: @TState) -> bool;
    fn is_escape_mode(self: @TState) -> bool;
    fn is_nav_fresh(self: @TState) -> bool;
}

/// Proven NAV and the public track record.
#[starknet::interface]
pub trait IPrivateVaultNav<TState> {
    /// Opens a new epoch: accrues fees and records the share supply, every tracked token's
    /// public balances in the vault and the vault account, and oracle prices. The NAV program
    /// must commit to exactly this snapshot. Callable by anyone, at most once per
    /// `min_epoch_interval`.
    fn snapshot(ref self: TState) -> NavSnapshot;

    /// Accepts a NAV for the latest snapshot if the fact registry holds a verified proof that
    /// the NAV program produced it. Callable by anyone.
    fn submit_nav(ref self: TState, report: NavReport) -> Checkpoint;

    /// The program output `submit_nav` expects for `report`, for provers and tests.
    fn expected_nav_output(self: @TState, report: NavReport) -> Array<felt252>;

    fn latest_snapshot(self: @TState) -> NavSnapshot;
    fn latest_checkpoint(self: @TState) -> Checkpoint;
    fn checkpoint_count(self: @TState) -> u64;
    /// Up to `count` checkpoints starting at index `from`, oldest first.
    fn checkpoints(self: @TState, from: u64, count: u64) -> Array<Checkpoint>;
    fn track_record(self: @TState) -> TrackRecord;
    fn nav_verifier(self: @TState) -> ContractAddress;
    fn nav_program_hash(self: @TState) -> felt252;
    fn pool_roots(self: @TState) -> ContractAddress;
    fn nullifier_key_hash(self: @TState) -> felt252;
}

/// Calls reserved for the guardian, the strategy service's onchain key.
#[starknet::interface]
pub trait IPrivateVaultOperations<TState> {
    /// Pays out a pending withdrawal from the vault's public balances. The payout must be
    /// worth at least what the shares are owed at a NAV proven after the request, and at most
    /// a small rounding tolerance more.
    fn fulfill_withdrawal(ref self: TState, request_id: u64, payouts: Span<TokenAmount>);

    /// Moves idle public balances to the vault account so they can be shielded into notes.
    /// The destination is fixed, so this cannot send funds anywhere else.
    fn release_to_account(ref self: TState, token: ContractAddress, amount: u256);

    /// In escape mode, opens in-kind redemption once every note has been unshielded.
    fn confirm_unshield_complete(ref self: TState);
}

/// Owner configuration. Everything that could hurt depositors goes through the timelock.
#[starknet::interface]
pub trait IPrivateVaultAdmin<TState> {
    /// Queues a change that can be executed after the timelock delay. Returns its id.
    fn propose_change(ref self: TState, change: ConfigChange) -> felt252;
    fn execute_change(ref self: TState, change: ConfigChange);
    fn cancel_change(ref self: TState, change: ConfigChange);
    /// When a queued change becomes executable, or zero if it is not queued.
    fn change_eta(self: @TState, change: ConfigChange) -> u64;
    fn timelock_delay(self: @TState) -> u64;

    /// Sets the vault account once, right after deployment. Later changes use the timelock.
    fn initialize_vault_account(ref self: TState, vault_account: ContractAddress);

    /// Pausing only stops deposits and trading, so it needs no delay.
    fn pause(ref self: TState);
    fn unpause(ref self: TState);
}
