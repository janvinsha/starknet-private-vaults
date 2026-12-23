//! DEMO ONLY. Accepts a NAV report from the vault's guardian without a STARK proof.
//!
//! Real NAVs are proven with the virtual Starknet OS, which needs prover access we don't have
//! yet. Until then the factory can name this verifier, so the rest of the vault (trading, fees,
//! withdrawals at the proven price) runs for real on Sepolia. The guardian still computes the NAV
//! with the same `NavReporter` program; only the proof is missing. The factory owner swaps this
//! out for zero (proofs required) once prover access exists, after the usual delay.

#[starknet::contract]
pub mod DemoNavVerifier {
    use starknet::{ContractAddress, get_caller_address};
    use crate::interfaces::factory::INavVerifier;
    use crate::interfaces::private_vault::{IPrivateVaultDispatcher, IPrivateVaultDispatcherTrait};

    #[storage]
    struct Storage {}

    #[abi(embed_v0)]
    impl DemoNavVerifierImpl of INavVerifier<ContractState> {
        fn verify(
            self: @ContractState,
            vault: ContractAddress,
            submitter: ContractAddress,
            message: felt252,
        ) -> bool {
            let _ = message;
            // Only the vault asks about itself, and only its guardian may post.
            if get_caller_address() != vault {
                return false;
            }
            submitter == IPrivateVaultDispatcher { contract_address: vault }.guardian()
        }
    }
}
