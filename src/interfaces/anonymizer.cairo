use starknet::ContractAddress;
use crate::strk20::objects::OpenNoteDeposit;

/// Limits the swap anonymizer applies to every trade, whoever sends it.
#[derive(Copy, Drop, Debug, PartialEq, Serde, starknet::Store)]
pub struct AnonymizerLimits {
    /// Most a fill may fall short of the oracle's fair value, in basis points.
    pub max_slippage_bps: u16,
    /// Largest trade, valued in `quote_token`. Zero means no cap.
    pub max_trade_value: u256,
}

/// A swap helper the STRK20 privacy pool calls inside a private transaction.
///
/// The pool sends `amount_in` of `token_in` to this contract, calls `privacy_invoke`, then
/// collects whatever this contract approved and turns it into the open note `note_id`. The
/// trader stays hidden because only the pool ever calls in.
#[starknet::interface]
pub trait IPrivateSwapAnonymizer<TState> {
    fn privacy_invoke(
        ref self: TState,
        token_in: ContractAddress,
        amount_in: u128,
        token_out: ContractAddress,
        min_amount_out: u128,
        note_id: felt252,
        route: Span<felt252>,
    ) -> Span<OpenNoteDeposit>;

    /// Lowest output `privacy_invoke` accepts for this trade: the caller's minimum or the
    /// oracle floor, whichever is higher.
    fn min_output(
        self: @TState,
        token_in: ContractAddress,
        amount_in: u128,
        token_out: ContractAddress,
        min_amount_out: u128,
    ) -> u256;

    fn pool(self: @TState) -> ContractAddress;
    fn swap_adapter(self: @TState) -> ContractAddress;
    fn price_oracle(self: @TState) -> ContractAddress;
    fn quote_token(self: @TState) -> ContractAddress;
    fn limits(self: @TState) -> AnonymizerLimits;
    fn is_token_allowed(self: @TState, token: ContractAddress) -> bool;
}

/// Owner settings. Deploy with a timelock as owner so traders see changes coming.
#[starknet::interface]
pub trait IPrivateSwapAnonymizerAdmin<TState> {
    fn set_swap_adapter(ref self: TState, swap_adapter: ContractAddress);
    fn set_price_oracle(ref self: TState, price_oracle: ContractAddress);
    fn set_limits(ref self: TState, limits: AnonymizerLimits);
    fn set_token_allowed(ref self: TState, token: ContractAddress, allowed: bool);
    fn pause(ref self: TState);
    fn unpause(ref self: TState);
}
