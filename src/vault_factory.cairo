//! Opens copy-trading vaults on demand. Whoever calls `create_vault` becomes the new vault's
//! leader and fee recipient. Every vault shares the factory's base asset, swap adapter, price
//! oracle and token list, and the factory keeps ownership with no admin functions of its own, so
//! nobody can change a vault's terms, venue or leader after it is created.

#[starknet::contract]
pub mod VaultFactory {
    use core::num::traits::Zero;
    use core::poseidon::poseidon_hash_span;
    use starknet::storage::{
        Map, MutableVecTrait, StorageMapReadAccess, StorageMapWriteAccess, StoragePathEntry,
        StoragePointerReadAccess, StoragePointerWriteAccess, Vec, VecTrait,
    };
    use starknet::syscalls::deploy_syscall;
    use starknet::{
        ClassHash, ContractAddress, SyscallResultTrait, get_caller_address, get_contract_address,
    };
    use crate::constants::{
        MAX_ENTRY_FEE_BPS, MAX_EXIT_FEE_BPS, MAX_MANAGEMENT_FEE_BPS, MAX_SLIPPAGE_BPS,
        MAX_TRACKED_TOKENS,
    };
    use crate::errors;
    use crate::interfaces::vault::{IVaultAdminDispatcher, IVaultAdminDispatcherTrait};
    use crate::interfaces::vault_factory::IVaultFactory;
    use crate::types::FeeConfig;

    /// Most vaults returned by one `vaults` call.
    const MAX_PAGE: u64 = 100;

    #[storage]
    struct Storage {
        vault_class_hash: ClassHash,
        asset: ContractAddress,
        swap_adapter: ContractAddress,
        price_oracle: ContractAddress,
        extra_tokens: Vec<ContractAddress>,
        vaults: Vec<ContractAddress>,
        vaults_by_leader: Map<ContractAddress, Vec<ContractAddress>>,
        is_vault: Map<ContractAddress, bool>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        VaultCreated: VaultCreated,
    }

    #[derive(Drop, starknet::Event)]
    pub struct VaultCreated {
        #[key]
        pub vault: ContractAddress,
        #[key]
        pub leader: ContractAddress,
        pub index: u64,
        pub name: ByteArray,
        pub symbol: ByteArray,
        pub fee_config: FeeConfig,
        pub max_slippage_bps: u16,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        vault_class_hash: ClassHash,
        asset: ContractAddress,
        swap_adapter: ContractAddress,
        price_oracle: ContractAddress,
        extra_tokens: Array<ContractAddress>,
    ) {
        assert(vault_class_hash.is_non_zero(), errors::ZERO_ADDRESS);
        assert(asset.is_non_zero(), errors::ZERO_ADDRESS);
        assert(swap_adapter.is_non_zero(), errors::ZERO_ADDRESS);
        assert(price_oracle.is_non_zero(), errors::ZERO_ADDRESS);
        // The vault tracks its asset plus these, so leave room under its token cap.
        assert(extra_tokens.len().into() < MAX_TRACKED_TOKENS, errors::TOO_MANY_TOKENS);
        self.vault_class_hash.write(vault_class_hash);
        self.asset.write(asset);
        self.swap_adapter.write(swap_adapter);
        self.price_oracle.write(price_oracle);
        for token in extra_tokens {
            assert(token.is_non_zero(), errors::ZERO_ADDRESS);
            assert(token != asset, errors::TOKEN_ALREADY_ALLOWED);
            let mut i = 0;
            let n = self.extra_tokens.len();
            while i != n {
                assert(self.extra_tokens.at(i).read() != token, errors::TOKEN_ALREADY_ALLOWED);
                i += 1;
            }
            self.extra_tokens.push(token);
        }
    }

    #[abi(embed_v0)]
    impl VaultFactoryImpl of IVaultFactory<ContractState> {
        fn create_vault(
            ref self: ContractState,
            name: ByteArray,
            symbol: ByteArray,
            fee_config: FeeConfig,
            max_slippage_bps: u16,
        ) -> ContractAddress {
            assert(name.len() != 0 && name.len() <= 64, errors::BAD_NAME);
            assert(symbol.len() != 0 && symbol.len() <= 16, errors::BAD_NAME);
            // The vault checks these too; checking first gives a clear error instead of a failed
            // deploy.
            assert(fee_config.entry_fee_bps <= MAX_ENTRY_FEE_BPS, errors::FEE_TOO_HIGH);
            assert(fee_config.exit_fee_bps <= MAX_EXIT_FEE_BPS, errors::FEE_TOO_HIGH);
            assert(fee_config.management_fee_bps <= MAX_MANAGEMENT_FEE_BPS, errors::FEE_TOO_HIGH);
            assert(max_slippage_bps <= MAX_SLIPPAGE_BPS, errors::SLIPPAGE_TOO_HIGH);
            let leader = get_caller_address();
            assert(leader.is_non_zero(), errors::ZERO_ADDRESS);
            let index = self.vaults.len();

            let mut calldata = array![];
            name.serialize(ref calldata);
            symbol.serialize(ref calldata);
            self.asset.read().serialize(ref calldata);
            get_contract_address().serialize(ref calldata); // owner
            leader.serialize(ref calldata);
            leader.serialize(ref calldata); // treasury: fees go to the leader
            self.swap_adapter.read().serialize(ref calldata);
            self.price_oracle.read().serialize(ref calldata);
            fee_config.serialize(ref calldata);
            max_slippage_bps.serialize(ref calldata);

            let salt = poseidon_hash_span(array![leader.into(), index.into()].span());
            let (vault, _) = deploy_syscall(
                self.vault_class_hash.read(), salt, calldata.span(), false,
            )
                .unwrap_syscall();

            let admin = IVaultAdminDispatcher { contract_address: vault };
            let mut i = 0;
            let n = self.extra_tokens.len();
            while i != n {
                admin.add_token(self.extra_tokens.at(i).read());
                i += 1;
            }

            self.vaults.push(vault);
            self.vaults_by_leader.entry(leader).push(vault);
            self.is_vault.write(vault, true);
            self
                .emit(
                    VaultCreated {
                        vault, leader, index, name, symbol, fee_config, max_slippage_bps,
                    },
                );
            vault
        }

        fn vault_class_hash(self: @ContractState) -> ClassHash {
            self.vault_class_hash.read()
        }

        fn asset(self: @ContractState) -> ContractAddress {
            self.asset.read()
        }

        fn swap_adapter(self: @ContractState) -> ContractAddress {
            self.swap_adapter.read()
        }

        fn price_oracle(self: @ContractState) -> ContractAddress {
            self.price_oracle.read()
        }

        fn extra_tokens(self: @ContractState) -> Array<ContractAddress> {
            let mut tokens = array![];
            let mut i = 0;
            let n = self.extra_tokens.len();
            while i != n {
                tokens.append(self.extra_tokens.at(i).read());
                i += 1;
            }
            tokens
        }

        fn vault_count(self: @ContractState) -> u64 {
            self.vaults.len()
        }

        fn vaults(self: @ContractState, from: u64, count: u64) -> Array<ContractAddress> {
            let mut out = array![];
            let total = self.vaults.len();
            if from >= total {
                return out;
            }
            let take = if count > MAX_PAGE {
                MAX_PAGE
            } else {
                count
            };
            let end = if total - from < take {
                total
            } else {
                from + take
            };
            let mut i = from;
            while i != end {
                out.append(self.vaults.at(i).read());
                i += 1;
            }
            out
        }

        fn vaults_of(self: @ContractState, leader: ContractAddress) -> Array<ContractAddress> {
            let list = self.vaults_by_leader.entry(leader);
            let mut out = array![];
            let mut i = 0;
            let n = list.len();
            while i != n {
                out.append(list.at(i).read());
                i += 1;
            }
            out
        }

        fn is_vault(self: @ContractState, vault: ContractAddress) -> bool {
            self.is_vault.read(vault)
        }
    }
}
