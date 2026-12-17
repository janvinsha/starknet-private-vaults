use starknet::{ClassHash, ContractAddress};
use crate::prices::{OracleConfig, TokenFeed};
use crate::types::{FeeConfig, Guards};

/// The shared setup every vault from this factory uses.
#[derive(Drop, Debug, Serde)]
pub struct FactoryConfig {
    pub vault_class_hash: ClassHash,
    pub pool: ContractAddress,
    pub anonymizer: ContractAddress,
    pub trade_guard: ContractAddress,
    pub nav_reporter: ContractAddress,
    pub oracle: OracleConfig,
    pub routers: Span<ContractAddress>,
    /// Tokens a vault may hold, with their Pragma pairs.
    pub tokens: Span<TokenFeed>,
}

/// What a leader chooses when creating a vault. The caller becomes the leader.
#[derive(Drop, Debug, Serde)]
pub struct CreateVaultParams {
    pub name: ByteArray,
    pub symbol: ByteArray,
    pub asset: ContractAddress,
    /// Other tokens the vault may trade into, from the factory's list. The asset is added first.
    pub tokens: Span<ContractAddress>,
    pub guardian: ContractAddress,
    pub nullifier_key_hash: felt252,
    pub fee_config: FeeConfig,
    pub guards: Guards,
    pub salt: felt252,
}

#[starknet::interface]
pub trait IVaultFactory<TState> {
    fn create_vault(ref self: TState, params: CreateVaultParams) -> ContractAddress;
    fn vault_count(self: @TState) -> u64;
    fn vault_at(self: @TState, index: u64) -> ContractAddress;
    fn vaults(self: @TState, from: u64, count: u64) -> Array<ContractAddress>;
    fn is_vault(self: @TState, vault: ContractAddress) -> bool;
    fn vaults_of(self: @TState, leader: ContractAddress) -> Array<ContractAddress>;
    fn vault_class_hash(self: @TState) -> ClassHash;
    /// `(pool, anonymizer, trade_guard, nav_reporter)`.
    fn infrastructure(
        self: @TState,
    ) -> (ContractAddress, ContractAddress, ContractAddress, ContractAddress);
    fn oracle(self: @TState) -> OracleConfig;
    fn routers(self: @TState) -> Array<ContractAddress>;
    fn allowed_tokens(self: @TState) -> Array<TokenFeed>;
}
