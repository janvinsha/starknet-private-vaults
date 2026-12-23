/// A minimal SRC-6 account for tests: checks a Stark-curve ECDSA signature `[r, s]` of the hash
/// against one public key, the way a standard account does.
#[starknet::contract]
pub mod MockAccount {
    use core::ecdsa::check_ecdsa_signature;
    use starknet::VALIDATED;
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
    use crate::interfaces::account::IAccount;

    #[storage]
    struct Storage {
        public_key: felt252,
    }

    #[constructor]
    fn constructor(ref self: ContractState, public_key: felt252) {
        self.public_key.write(public_key);
    }

    #[abi(embed_v0)]
    impl AccountImpl of IAccount<ContractState> {
        fn is_valid_signature(
            self: @ContractState, hash: felt252, signature: Array<felt252>,
        ) -> felt252 {
            if signature.len() != 2 {
                return 0;
            }
            if check_ecdsa_signature(
                hash, self.public_key.read(), *signature.at(0), *signature.at(1),
            ) {
                VALIDATED
            } else {
                0
            }
        }
    }
}
