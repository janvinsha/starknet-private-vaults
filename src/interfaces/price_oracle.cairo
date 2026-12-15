use starknet::ContractAddress;

/// Prices vault holdings in terms of another token.
///
/// Implementations wrap a price feed such as Pragma and must revert, rather than return a stale
/// or missing price, because the vault prices deposits from this value.
#[starknet::interface]
pub trait IPriceOracle<TState> {
    /// Returns the value of `amount` of `token`, in base units of `quote_token`.
    fn quote(
        self: @TState, token: ContractAddress, amount: u256, quote_token: ContractAddress,
    ) -> u256;
}
