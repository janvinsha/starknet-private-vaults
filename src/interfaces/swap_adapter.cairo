use starknet::ContractAddress;

/// A venue the vault routes leader trades through, such as an AVNU or Ekubo adapter.
///
/// The adapter pulls `amount_in` of `token_in` from the caller, which approves it beforehand,
/// and sends the output to `recipient`. The vault checks the output itself, so an adapter is
/// trusted to execute the route, not to enforce slippage.
#[starknet::interface]
pub trait ISwapAdapter<TState> {
    /// Swaps `amount_in` of `token_in` for `token_out` and returns the amount sent to
    /// `recipient`. `route` carries venue-specific routing data.
    fn swap(
        ref self: TState,
        token_in: ContractAddress,
        token_out: ContractAddress,
        amount_in: u256,
        min_amount_out: u256,
        recipient: ContractAddress,
        route: Span<felt252>,
    ) -> u256;
}
