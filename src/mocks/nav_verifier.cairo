#[starknet::interface]
pub trait IMockNavFactRegistry<TState> {
    fn register_fact(ref self: TState, fact: felt252);
}

/// Stands in for the proof verifier's fact registry (Integrity or SHARP on Starknet). Tests
/// register the fact a real proof of the NAV program would produce.
#[starknet::contract]
pub mod MockNavFactRegistry {
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use crate::interfaces::nav_verifier::INavFactRegistry;

    #[storage]
    struct Storage {
        facts: Map<felt252, bool>,
    }

    #[abi(embed_v0)]
    impl RegistryImpl of INavFactRegistry<ContractState> {
        fn is_valid_fact(self: @ContractState, fact: felt252) -> bool {
            self.facts.read(fact)
        }
    }

    #[abi(embed_v0)]
    impl MockImpl of super::IMockNavFactRegistry<ContractState> {
        fn register_fact(ref self: ContractState, fact: felt252) {
            self.facts.write(fact, true);
        }
    }
}
