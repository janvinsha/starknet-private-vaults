use starknet::ContractAddress;

/// A `(target, selector)` pair the vault account treats as a trade.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct TradeEntrypoint {
    pub target: ContractAddress,
    pub selector: felt252,
}

/// Read-only view of the vault account's fixed policy.
#[starknet::interface]
pub trait IVaultAccountPolicy<TState> {
    fn vault(self: @TState) -> ContractAddress;
    fn pool(self: @TState) -> ContractAddress;
    fn leader_public_key(self: @TState) -> felt252;
    fn guardian_public_key(self: @TState) -> felt252;
    fn escape_public_key(self: @TState) -> felt252;
    fn is_target_allowed(self: @TState, target: ContractAddress) -> bool;
    fn is_trade_entrypoint(self: @TState, target: ContractAddress, selector: felt252) -> bool;
}
