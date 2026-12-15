use crate::interfaces::pragma::PragmaPricesResponse;

#[starknet::interface]
pub trait IMockPragma<TState> {
    fn set_response(ref self: TState, pair_id: felt252, response: PragmaPricesResponse);
}

/// Stands in for Pragma: returns whatever response a test sets for a pair.
#[starknet::contract]
pub mod MockPragma {
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use crate::interfaces::pragma::{DataType, IPragmaABI, PragmaPricesResponse};

    #[storage]
    struct Storage {
        price: Map<felt252, u128>,
        decimals: Map<felt252, u32>,
        updated: Map<felt252, u64>,
        sources: Map<felt252, u32>,
    }

    #[abi(embed_v0)]
    impl PragmaImpl of IPragmaABI<ContractState> {
        fn get_data_median(self: @ContractState, data_type: DataType) -> PragmaPricesResponse {
            let pair_id = match data_type {
                DataType::SpotEntry(pair_id) => pair_id,
                DataType::FutureEntry((pair_id, _)) => pair_id,
                DataType::GenericEntry(pair_id) => pair_id,
            };
            PragmaPricesResponse {
                price: self.price.read(pair_id),
                decimals: self.decimals.read(pair_id),
                last_updated_timestamp: self.updated.read(pair_id),
                num_sources_aggregated: self.sources.read(pair_id),
                expiration_timestamp: Option::None,
            }
        }
    }

    #[abi(embed_v0)]
    impl MockImpl of super::IMockPragma<ContractState> {
        fn set_response(ref self: ContractState, pair_id: felt252, response: PragmaPricesResponse) {
            self.price.write(pair_id, response.price);
            self.decimals.write(pair_id, response.decimals);
            self.updated.write(pair_id, response.last_updated_timestamp);
            self.sources.write(pair_id, response.num_sources_aggregated);
        }
    }
}
