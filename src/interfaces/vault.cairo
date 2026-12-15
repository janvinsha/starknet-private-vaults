use starknet::ContractAddress;
use crate::types::{FeeConfig, TokenAmount};

/// Depositor-facing entry points and views.
#[starknet::interface]
pub trait ICopyTradingVault<TState> {
    /// Deposits `assets` of the base asset and mints shares to `receiver`.
    /// Reverts if fewer than `min_shares` would be minted.
    fn deposit(ref self: TState, assets: u256, receiver: ContractAddress, min_shares: u256) -> u256;

    /// Burns `shares` from the caller and sends `receiver` a pro-rata slice of every token the
    /// vault holds. Always available, including while the vault is paused.
    fn redeem(ref self: TState, shares: u256, receiver: ContractAddress) -> Array<TokenAmount>;

    /// Mints any management fee owed to the treasury and returns the shares minted.
    fn accrue_management_fee(ref self: TState) -> u256;

    fn asset(self: @TState) -> ContractAddress;
    fn leader(self: @TState) -> ContractAddress;
    fn treasury(self: @TState) -> ContractAddress;
    fn swap_adapter(self: @TState) -> ContractAddress;
    fn price_oracle(self: @TState) -> ContractAddress;
    fn fee_config(self: @TState) -> FeeConfig;
    fn max_slippage_bps(self: @TState) -> u16;
    fn tracked_tokens(self: @TState) -> Array<ContractAddress>;
    fn is_token_allowed(self: @TState, token: ContractAddress) -> bool;

    /// Net asset value: every holding priced in the base asset.
    fn total_assets(self: @TState) -> u256;

    /// Management fee shares that the next accrual would mint.
    fn pending_management_fee_shares(self: @TState) -> u256;

    /// Shares a deposit of `assets` would mint right now, after fees.
    fn preview_deposit(self: @TState, assets: u256) -> u256;

    /// Tokens a redemption of `shares` would pay out right now, after fees.
    fn preview_redeem(self: @TState, shares: u256) -> Array<TokenAmount>;
}

/// Entry point reserved for the vault's leader.
#[starknet::interface]
pub trait IVaultTrading<TState> {
    /// Swaps vault holdings through the configured adapter and returns the amount received.
    /// The effective minimum output is the larger of `min_amount_out` and the oracle price
    /// less the vault's maximum slippage.
    fn execute_swap(
        ref self: TState,
        token_in: ContractAddress,
        token_out: ContractAddress,
        amount_in: u256,
        min_amount_out: u256,
        route: Span<felt252>,
    ) -> u256;
}

/// Owner-only configuration.
#[starknet::interface]
pub trait IVaultAdmin<TState> {
    fn set_leader(ref self: TState, leader: ContractAddress);
    fn set_treasury(ref self: TState, treasury: ContractAddress);
    fn set_swap_adapter(ref self: TState, swap_adapter: ContractAddress);
    fn set_price_oracle(ref self: TState, price_oracle: ContractAddress);
    fn set_fee_config(ref self: TState, fee_config: FeeConfig);
    fn set_max_slippage_bps(ref self: TState, max_slippage_bps: u16);
    fn add_token(ref self: TState, token: ContractAddress);
    fn remove_token(ref self: TState, token: ContractAddress);
    fn pause(ref self: TState);
    fn unpause(ref self: TState);
}
