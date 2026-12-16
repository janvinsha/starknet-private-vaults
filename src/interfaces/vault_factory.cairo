use starknet::{ClassHash, ContractAddress};
use crate::types::FeeConfig;

/// Lets any wallet open its own copy-trading vault and lead it.
#[starknet::interface]
pub trait IVaultFactory<TState> {
    /// Deploys a vault with the caller as its leader and fee recipient, and returns its address.
    /// The factory stays the vault's owner and has no way to change a vault after this, so the
    /// terms a leader picks here are fixed for the vault's life.
    fn create_vault(
        ref self: TState,
        name: ByteArray,
        symbol: ByteArray,
        fee_config: FeeConfig,
        max_slippage_bps: u16,
    ) -> ContractAddress;

    fn vault_class_hash(self: @TState) -> ClassHash;
    fn asset(self: @TState) -> ContractAddress;
    fn swap_adapter(self: @TState) -> ContractAddress;
    fn price_oracle(self: @TState) -> ContractAddress;
    /// Tokens every new vault can trade besides its base asset.
    fn extra_tokens(self: @TState) -> Array<ContractAddress>;

    fn vault_count(self: @TState) -> u64;
    /// Up to `count` vaults starting at index `from`, oldest first.
    fn vaults(self: @TState, from: u64, count: u64) -> Array<ContractAddress>;
    /// Every vault `leader` created through this factory, oldest first.
    fn vaults_of(self: @TState, leader: ContractAddress) -> Array<ContractAddress>;
    fn is_vault(self: @TState, vault: ContractAddress) -> bool;
}
