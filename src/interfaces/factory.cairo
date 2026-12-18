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
    /// May change the guardian, after `GUARDIAN_CHANGE_DELAY`, and hand this role on.
    pub owner: ContractAddress,
    /// Co-signs every vault's pool actions with its leader. Every vault asks the factory for it,
    /// so it can later move to StarkWare's Enclave without redeploying any vault.
    pub guardian: ContractAddress,
    /// Checks NAV reports instead of a STARK proof. Zero means every NAV needs a proof from the
    /// virtual Starknet OS. A non-zero verifier is the demo path until prover access exists, and
    /// can be swapped the same way as the guardian.
    pub nav_verifier: ContractAddress,
}

/// What a leader chooses when creating a vault. The caller becomes the leader.
#[derive(Drop, Debug, Serde)]
pub struct CreateVaultParams {
    pub name: ByteArray,
    pub symbol: ByteArray,
    pub asset: ContractAddress,
    /// Other tokens the vault may trade into, from the factory's list. The asset is added first.
    pub tokens: Span<ContractAddress>,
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
    /// The guardian every vault from this factory uses now.
    fn guardian(self: @TState) -> ContractAddress;
    /// A scheduled guardian and when it takes over, or zero if none is scheduled.
    fn pending_guardian(self: @TState) -> (ContractAddress, u64);
    fn owner(self: @TState) -> ContractAddress;
    /// Schedules `guardian` to take over after `GUARDIAN_CHANGE_DELAY`, so depositors see the
    /// change coming. Owner only.
    fn set_guardian(ref self: TState, guardian: ContractAddress);
    fn transfer_ownership(ref self: TState, new_owner: ContractAddress);
    /// The NAV verifier every vault uses now; zero means a STARK proof is required.
    fn nav_verifier(self: @TState) -> ContractAddress;
    /// A scheduled verifier change, whether one is scheduled, and when it takes over.
    fn pending_nav_verifier(self: @TState) -> (ContractAddress, bool, u64);
    /// Schedules a new NAV verifier, or zero to require proofs, after `GUARDIAN_CHANGE_DELAY`.
    /// Owner only.
    fn set_nav_verifier(ref self: TState, verifier: ContractAddress);
}

/// Accepts or refuses a NAV report in place of a STARK proof.
#[starknet::interface]
pub trait INavVerifier<TState> {
    /// Whether `submitter` may post the NAV report whose message hash is `message` for `vault`.
    fn verify(
        self: @TState, vault: ContractAddress, submitter: ContractAddress, message: felt252,
    ) -> bool;
}
