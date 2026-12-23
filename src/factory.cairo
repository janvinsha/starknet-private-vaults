//! Anyone can create a vault here and becomes its leader.
//!
//! The factory holds what every vault shares: the vault class, the STRK20 pool, StarkWare's
//! shadow account anonymizer, the trade guard, the NAV reporter, Pragma's settings, the DEX
//! routers and the tokens a vault may hold. A leader picks the rest (name, asset, tokens, fees
//! and guards), and nothing a leader picks changes after the vault is created. The factory keeps
//! the list of vaults the explorer reads.
//!
//! The factory also names the guardian, the second signer on every vault's pool actions. Vaults
//! ask the factory for it each time, so the guardian can move to StarkWare's Enclave without
//! redeploying a vault. The owner can only schedule a new guardian, which takes over after
//! `GUARDIAN_CHANGE_DELAY`, and hand the owner role on.
//!
//! It also names the NAV verifier. Zero, the target, means every NAV needs a STARK proof from
//! the virtual Starknet OS. Until prover access exists, a demo verifier can stand in; it is
//! changed the same way as the guardian, with the same delay. Nothing else is adjustable.

#[starknet::contract]
pub mod VaultFactory {
    use core::num::traits::Zero;
    use core::poseidon::poseidon_hash_span;
    use openzeppelin_utils::deployments::calculate_contract_address_from_deploy_syscall;
    use starknet::storage::{
        Map, MutableVecTrait, StorageMapReadAccess, StorageMapWriteAccess, StoragePathEntry,
        StoragePointerReadAccess, StoragePointerWriteAccess, Vec, VecTrait,
    };
    use starknet::syscalls::deploy_syscall;
    use starknet::{
        ClassHash, ContractAddress, SyscallResultTrait, get_block_timestamp, get_caller_address,
        get_contract_address,
    };
    use crate::constants::GUARDIAN_CHANGE_DELAY;
    use crate::errors;
    use crate::interfaces::factory::{CreateVaultParams, FactoryConfig, IVaultFactory};
    use crate::interfaces::private_vault::VaultConfig;
    use crate::prices::{OracleConfig, TokenFeed, assert_valid_config};
    use crate::types::{assert_valid_fees, assert_valid_guards, assert_valid_signers};

    #[storage]
    struct Storage {
        vault_class_hash: ClassHash,
        pool: ContractAddress,
        anonymizer: ContractAddress,
        trade_guard: ContractAddress,
        nav_reporter: ContractAddress,
        oracle: OracleConfig,
        routers: Vec<ContractAddress>,
        tokens: Vec<ContractAddress>,
        pair_of: Map<ContractAddress, felt252>,
        vaults: Vec<ContractAddress>,
        is_vault: Map<ContractAddress, bool>,
        vaults_of: Map<ContractAddress, Vec<ContractAddress>>,
        owner: ContractAddress,
        guardian: ContractAddress,
        pending_guardian: ContractAddress,
        guardian_effective_at: u64,
        nav_verifier: ContractAddress,
        pending_nav_verifier: ContractAddress,
        nav_verifier_scheduled: bool,
        nav_verifier_effective_at: u64,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        VaultCreated: VaultCreated,
        GuardianScheduled: GuardianScheduled,
        OwnershipTransferred: OwnershipTransferred,
        NavVerifierScheduled: NavVerifierScheduled,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct NavVerifierScheduled {
        pub verifier: ContractAddress,
        pub effective_at: u64,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct GuardianScheduled {
        pub guardian: ContractAddress,
        pub effective_at: u64,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct OwnershipTransferred {
        pub previous: ContractAddress,
        pub owner: ContractAddress,
    }

    #[derive(Drop, PartialEq, Debug, starknet::Event)]
    pub struct VaultCreated {
        #[key]
        pub vault: ContractAddress,
        #[key]
        pub leader: ContractAddress,
        pub guardian: ContractAddress,
        pub asset: ContractAddress,
        pub index: u64,
    }

    #[constructor]
    fn constructor(ref self: ContractState, config: FactoryConfig) {
        let FactoryConfig {
            vault_class_hash,
            pool,
            anonymizer,
            trade_guard,
            nav_reporter,
            oracle,
            routers,
            tokens,
            owner,
            guardian,
            nav_verifier,
        } = config;
        self.nav_verifier.write(nav_verifier);
        assert(owner.is_non_zero() && guardian.is_non_zero(), errors::ZERO_ADDRESS);
        self.owner.write(owner);
        self.guardian.write(guardian);
        assert(vault_class_hash.is_non_zero(), errors::ZERO_ADDRESS);
        assert(
            pool.is_non_zero()
                && anonymizer.is_non_zero()
                && trade_guard.is_non_zero()
                && nav_reporter.is_non_zero(),
            errors::ZERO_ADDRESS,
        );
        assert_valid_config(oracle);
        assert(routers.len() != 0, errors::NO_ROUTERS);
        assert(tokens.len() != 0, errors::TOKEN_NOT_ALLOWED);
        self.vault_class_hash.write(vault_class_hash);
        self.pool.write(pool);
        self.anonymizer.write(anonymizer);
        self.trade_guard.write(trade_guard);
        self.nav_reporter.write(nav_reporter);
        self.oracle.write(oracle);
        for router in routers {
            assert((*router).is_non_zero(), errors::ZERO_ADDRESS);
            self.routers.push(*router);
        }
        for entry in tokens {
            assert((*entry.token).is_non_zero() && *entry.pair_id != 0, errors::TOKEN_NOT_ALLOWED);
            assert(self.pair_of.read(*entry.token) == 0, errors::TOKEN_ALREADY_ALLOWED);
            self.pair_of.write(*entry.token, *entry.pair_id);
            self.tokens.push(*entry.token);
        }
    }

    #[abi(embed_v0)]
    impl VaultFactoryImpl of IVaultFactory<ContractState> {
        fn create_vault(ref self: ContractState, params: CreateVaultParams) -> ContractAddress {
            let leader = get_caller_address();
            let CreateVaultParams {
                name, symbol, asset, tokens, nullifier_key_hash, fee_config, guards, salt,
            } = params;
            let guardian = self._guardian();
            assert(name.len() != 0 && symbol.len() != 0, errors::BAD_NAME);
            // The vault checks these again; checking first gives a clear error instead of a
            // failed deployment.
            assert_valid_signers(leader, guardian, nullifier_key_hash);
            assert_valid_fees(fee_config);
            assert_valid_guards(guards);

            let mut feeds = array![self._feed(asset)];
            for token in tokens {
                assert(*token != asset, errors::TOKEN_ALREADY_ALLOWED);
                feeds.append(self._feed(*token));
            }
            let mut routers = array![];
            for i in 0..self.routers.len() {
                routers.append(self.routers.at(i).read());
            }

            let config = VaultConfig {
                name,
                symbol,
                asset,
                tokens: feeds.span(),
                leader,
                factory: get_contract_address(),
                nullifier_key_hash,
                fee_config,
                guards,
                pool: self.pool.read(),
                anonymizer: self.anonymizer.read(),
                trade_guard: self.trade_guard.read(),
                nav_reporter: self.nav_reporter.read(),
                oracle: self.oracle.read(),
                routers: routers.span(),
            };
            let mut calldata = array![];
            config.serialize(ref calldata);
            // The leader's address is in the salt, so nobody can take a leader's address first.
            let vault_salt = poseidon_hash_span(array![leader.into(), salt].span());
            let class_hash = self.vault_class_hash.read();
            let expected = calculate_contract_address_from_deploy_syscall(
                vault_salt, class_hash, calldata.span(), get_contract_address(),
            );
            assert(!self.is_vault.read(expected), errors::SALT_USED);
            let (vault, _) = deploy_syscall(class_hash, vault_salt, calldata.span(), false)
                .unwrap_syscall();

            let index = self.vaults.len();
            self.vaults.push(vault);
            self.is_vault.write(vault, true);
            self.vaults_of.entry(leader).push(vault);
            self.emit(VaultCreated { vault, leader, guardian, asset, index });
            vault
        }

        fn vault_count(self: @ContractState) -> u64 {
            self.vaults.len()
        }

        fn vault_at(self: @ContractState, index: u64) -> ContractAddress {
            assert(index < self.vaults.len(), errors::BAD_REQUEST);
            self.vaults.at(index).read()
        }

        fn vaults(self: @ContractState, from: u64, count: u64) -> Array<ContractAddress> {
            let total = self.vaults.len();
            let mut result = array![];
            let mut i = from;
            while i < total && i < from + count {
                result.append(self.vaults.at(i).read());
                i += 1;
            }
            result
        }

        fn is_vault(self: @ContractState, vault: ContractAddress) -> bool {
            self.is_vault.read(vault)
        }

        fn vaults_of(self: @ContractState, leader: ContractAddress) -> Array<ContractAddress> {
            let list = self.vaults_of.entry(leader);
            let mut result = array![];
            for i in 0..list.len() {
                result.append(list.at(i).read());
            }
            result
        }

        fn vault_class_hash(self: @ContractState) -> ClassHash {
            self.vault_class_hash.read()
        }

        fn infrastructure(
            self: @ContractState,
        ) -> (ContractAddress, ContractAddress, ContractAddress, ContractAddress) {
            (
                self.pool.read(),
                self.anonymizer.read(),
                self.trade_guard.read(),
                self.nav_reporter.read(),
            )
        }

        fn oracle(self: @ContractState) -> OracleConfig {
            self.oracle.read()
        }

        fn routers(self: @ContractState) -> Array<ContractAddress> {
            let mut result = array![];
            for i in 0..self.routers.len() {
                result.append(self.routers.at(i).read());
            }
            result
        }

        fn allowed_tokens(self: @ContractState) -> Array<TokenFeed> {
            let mut result = array![];
            for i in 0..self.tokens.len() {
                let token = self.tokens.at(i).read();
                result.append(TokenFeed { token, pair_id: self.pair_of.read(token) });
            }
            result
        }

        fn guardian(self: @ContractState) -> ContractAddress {
            self._guardian()
        }

        fn pending_guardian(self: @ContractState) -> (ContractAddress, u64) {
            let pending = self.pending_guardian.read();
            let effective_at = self.guardian_effective_at.read();
            if pending.is_zero() || get_block_timestamp() >= effective_at {
                return (Zero::zero(), 0);
            }
            (pending, effective_at)
        }

        fn owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn set_guardian(ref self: ContractState, guardian: ContractAddress) {
            self._assert_owner();
            assert(guardian.is_non_zero(), errors::ZERO_ADDRESS);
            // Settle a change that has already taken over before scheduling the next one.
            self.guardian.write(self._guardian());
            let effective_at = get_block_timestamp() + GUARDIAN_CHANGE_DELAY;
            self.pending_guardian.write(guardian);
            self.guardian_effective_at.write(effective_at);
            self.emit(GuardianScheduled { guardian, effective_at });
        }

        fn nav_verifier(self: @ContractState) -> ContractAddress {
            self._nav_verifier()
        }

        fn pending_nav_verifier(self: @ContractState) -> (ContractAddress, bool, u64) {
            let effective_at = self.nav_verifier_effective_at.read();
            if !self.nav_verifier_scheduled.read() || get_block_timestamp() >= effective_at {
                return (Zero::zero(), false, 0);
            }
            (self.pending_nav_verifier.read(), true, effective_at)
        }

        fn set_nav_verifier(ref self: ContractState, verifier: ContractAddress) {
            self._assert_owner();
            self.nav_verifier.write(self._nav_verifier());
            let effective_at = get_block_timestamp() + GUARDIAN_CHANGE_DELAY;
            self.pending_nav_verifier.write(verifier);
            self.nav_verifier_scheduled.write(true);
            self.nav_verifier_effective_at.write(effective_at);
            self.emit(NavVerifierScheduled { verifier, effective_at });
        }

        fn transfer_ownership(ref self: ContractState, new_owner: ContractAddress) {
            self._assert_owner();
            assert(new_owner.is_non_zero(), errors::ZERO_ADDRESS);
            let previous = self.owner.read();
            self.owner.write(new_owner);
            self.emit(OwnershipTransferred { previous, owner: new_owner });
        }
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        /// The scheduled guardian once its delay has passed, the current one before.
        fn _guardian(self: @ContractState) -> ContractAddress {
            let pending = self.pending_guardian.read();
            if pending.is_non_zero() && get_block_timestamp() >= self.guardian_effective_at.read() {
                return pending;
            }
            self.guardian.read()
        }

        /// The scheduled verifier once its delay has passed, the current one before.
        fn _nav_verifier(self: @ContractState) -> ContractAddress {
            if self.nav_verifier_scheduled.read()
                && get_block_timestamp() >= self.nav_verifier_effective_at.read() {
                return self.pending_nav_verifier.read();
            }
            self.nav_verifier.read()
        }

        fn _assert_owner(self: @ContractState) {
            assert(get_caller_address() == self.owner.read(), errors::NOT_OWNER);
        }

        fn _feed(self: @ContractState, token: ContractAddress) -> TokenFeed {
            let pair_id = self.pair_of.read(token);
            assert(pair_id != 0, errors::TOKEN_NOT_ALLOWED);
            TokenFeed { token, pair_id }
        }
    }
}
