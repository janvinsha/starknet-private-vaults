//! The account that owns the vault's privacy-pool notes.
//!
//! STRK20 notes belong to an account, so the vault's holdings need one. This account is not a
//! person's wallet: its policy is fixed at deployment and it cannot be upgraded.
//!
//! - Normal transactions need two signatures, the leader's and the guardian's. The guardian
//!   key lives in the strategy server, which only co-signs trades that pass its guards.
//! - Calls may only go to an allow-list of targets (the pool and the vault's tokens).
//! - Calls listed as trades are refused whenever the vault says trading is not allowed: NAV
//!   stale, loss stop hit, leader stake too small, paused or in escape mode.
//! - In escape mode a single guardian or escape-key signature may call the pool or send
//!   tokens back to the vault, and nothing else, so holders can be paid in kind.
//!
//! Known limit: a leader and guardian acting together could still trade badly inside the
//! anonymizer's floor and size cap. The proven NAV and loss stop bound the damage over time.

#[starknet::contract(account)]
pub mod VaultAccount {
    use core::ecdsa::check_ecdsa_signature;
    use core::num::traits::Zero;
    use starknet::account::Call;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::syscalls::call_contract_syscall;
    use starknet::{
        ContractAddress, SyscallResultTrait, get_caller_address, get_tx_info,
    };
    use crate::errors;
    use crate::interfaces::private_vault::{IPrivateVaultDispatcher, IPrivateVaultDispatcherTrait};
    use crate::interfaces::vault_account::{IVaultAccountPolicy, TradeEntrypoint};

    /// SNIP-6 and SNIP-5 interface ids.
    pub const ISRC6_ID: felt252 = 0x2ceccef7f994940b3962a6c67e0ba4fcd37df7d131417c604f91e03caecc1cd;
    pub const ISRC5_ID: felt252 = 0x3f918d17e5ee77373b56385708f855659a07f75997f365cf87748628532a055;

    /// Signature layouts. The first felt says which one is used.
    pub const SIG_JOINT: felt252 = 0;
    pub const SIG_ESCAPE: felt252 = 1;

    pub const TRANSFER_SELECTOR: felt252 = selector!("transfer");

    pub mod Errors {
        pub const INVALID_CALLER: felt252 = 'Account: invalid caller';
        pub const INVALID_SIGNATURE: felt252 = 'Account: invalid signature';
        pub const TARGET_NOT_ALLOWED: felt252 = 'Account: target not allowed';
        pub const TRADING_BLOCKED: felt252 = 'Account: trading not allowed';
        pub const ESCAPE_CALL: felt252 = 'Account: not an escape call';
        pub const NO_DECLARE: felt252 = 'Account: declare not allowed';
        pub const BAD_TX_VERSION: felt252 = 'Account: bad tx version';
    }

    #[storage]
    struct Storage {
        vault: ContractAddress,
        pool: ContractAddress,
        leader_public_key: felt252,
        guardian_public_key: felt252,
        escape_public_key: felt252,
        allowed_targets: Map<ContractAddress, bool>,
        trade_entrypoints: Map<(ContractAddress, felt252), bool>,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        vault: ContractAddress,
        pool: ContractAddress,
        leader_public_key: felt252,
        guardian_public_key: felt252,
        escape_public_key: felt252,
        allowed_targets: Span<ContractAddress>,
        trade_entrypoints: Span<TradeEntrypoint>,
    ) {
        assert(vault.is_non_zero() && pool.is_non_zero(), errors::ZERO_ADDRESS);
        assert(leader_public_key != 0 && guardian_public_key != 0, Errors::INVALID_SIGNATURE);
        assert(leader_public_key != guardian_public_key, Errors::INVALID_SIGNATURE);
        self.vault.write(vault);
        self.pool.write(pool);
        self.leader_public_key.write(leader_public_key);
        self.guardian_public_key.write(guardian_public_key);
        self.escape_public_key.write(escape_public_key);
        self.allowed_targets.write(pool, true);
        for target in allowed_targets {
            self.allowed_targets.write(*target, true);
        }
        for entry in trade_entrypoints {
            self.trade_entrypoints.write((*entry.target, *entry.selector), true);
        }
    }

    #[abi(per_item)]
    #[generate_trait]
    impl AccountProtocol of AccountProtocolTrait {
        #[external(v0)]
        fn __validate__(self: @ContractState, calls: Array<Call>) -> felt252 {
            self._assert_protocol_caller();
            let tx_info = get_tx_info().unbox();
            assert(tx_info.version.into() >= 1_u256, Errors::BAD_TX_VERSION);
            assert(
                self._is_valid(tx_info.transaction_hash, tx_info.signature, true),
                Errors::INVALID_SIGNATURE,
            );
            starknet::VALIDATED
        }

        #[external(v0)]
        fn __execute__(ref self: ContractState, calls: Array<Call>) -> Array<Span<felt252>> {
            self._assert_protocol_caller();
            let signature = get_tx_info().unbox().signature;
            let escape = *signature.at(0) == SIG_ESCAPE;
            let vault = IPrivateVaultDispatcher { contract_address: self.vault.read() };
            let mut results = array![];
            for call in calls.span() {
                if escape {
                    assert(vault.is_escape_mode(), errors::NOT_ESCAPE_MODE);
                    self._assert_escape_call(call);
                } else {
                    assert(self.allowed_targets.read(*call.to), Errors::TARGET_NOT_ALLOWED);
                    if self.trade_entrypoints.read((*call.to, *call.selector)) {
                        assert(vault.is_trading_allowed(), Errors::TRADING_BLOCKED);
                    }
                }
                results
                    .append(
                        call_contract_syscall(*call.to, *call.selector, *call.calldata)
                            .unwrap_syscall(),
                    );
            }
            results
        }

        #[external(v0)]
        fn __validate_declare__(self: @ContractState, class_hash: felt252) -> felt252 {
            core::panic_with_felt252(Errors::NO_DECLARE)
        }

        #[external(v0)]
        fn __validate_deploy__(
            self: @ContractState,
            class_hash: felt252,
            contract_address_salt: felt252,
            vault: ContractAddress,
            pool: ContractAddress,
            leader_public_key: felt252,
            guardian_public_key: felt252,
            escape_public_key: felt252,
            allowed_targets: Span<ContractAddress>,
            trade_entrypoints: Span<TradeEntrypoint>,
        ) -> felt252 {
            let tx_info = get_tx_info().unbox();
            assert(
                self._is_valid(tx_info.transaction_hash, tx_info.signature, false),
                Errors::INVALID_SIGNATURE,
            );
            starknet::VALIDATED
        }

        /// SNIP-6. Only the joint leader and guardian signature counts here, so nothing can
        /// sign for the vault off-chain with a single key.
        #[external(v0)]
        fn is_valid_signature(
            self: @ContractState, hash: felt252, signature: Array<felt252>,
        ) -> felt252 {
            if self._is_valid(hash, signature.span(), false) {
                starknet::VALIDATED
            } else {
                0
            }
        }

        #[external(v0)]
        fn supports_interface(self: @ContractState, interface_id: felt252) -> bool {
            interface_id == ISRC6_ID || interface_id == ISRC5_ID
        }
    }

    #[abi(embed_v0)]
    impl PolicyImpl of IVaultAccountPolicy<ContractState> {
        fn vault(self: @ContractState) -> ContractAddress {
            self.vault.read()
        }

        fn pool(self: @ContractState) -> ContractAddress {
            self.pool.read()
        }

        fn leader_public_key(self: @ContractState) -> felt252 {
            self.leader_public_key.read()
        }

        fn guardian_public_key(self: @ContractState) -> felt252 {
            self.guardian_public_key.read()
        }

        fn escape_public_key(self: @ContractState) -> felt252 {
            self.escape_public_key.read()
        }

        fn is_target_allowed(self: @ContractState, target: ContractAddress) -> bool {
            self.allowed_targets.read(target)
        }

        fn is_trade_entrypoint(
            self: @ContractState, target: ContractAddress, selector: felt252,
        ) -> bool {
            self.trade_entrypoints.read((target, selector))
        }
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn _assert_protocol_caller(self: @ContractState) {
            assert(get_caller_address().is_zero(), Errors::INVALID_CALLER);
        }

        /// `[0, r_leader, s_leader, r_guardian, s_guardian]` or, when `allow_escape`,
        /// `[1, r, s]` by the guardian or escape key. What an escape signature may do is
        /// checked in `__execute__`.
        fn _is_valid(
            self: @ContractState, hash: felt252, signature: Span<felt252>, allow_escape: bool,
        ) -> bool {
            if signature.len() == 0 {
                return false;
            }
            let kind = *signature.at(0);
            if kind == SIG_JOINT && signature.len() == 5 {
                return check_ecdsa_signature(
                    hash, self.leader_public_key.read(), *signature.at(1), *signature.at(2),
                )
                    && check_ecdsa_signature(
                        hash, self.guardian_public_key.read(), *signature.at(3), *signature.at(4),
                    );
            }
            if allow_escape && kind == SIG_ESCAPE && signature.len() == 3 {
                let r = *signature.at(1);
                let s = *signature.at(2);
                let escape_key = self.escape_public_key.read();
                return check_ecdsa_signature(hash, self.guardian_public_key.read(), r, s)
                    || (escape_key != 0 && check_ecdsa_signature(hash, escape_key, r, s));
            }
            false
        }

        /// Escape calls may touch the pool, or send an allowed token back to the vault.
        fn _assert_escape_call(self: @ContractState, call: @Call) {
            let target = *call.to;
            if target == self.pool.read() {
                return;
            }
            assert(self.allowed_targets.read(target), Errors::ESCAPE_CALL);
            assert(*call.selector == TRANSFER_SELECTOR, Errors::ESCAPE_CALL);
            let calldata = *call.calldata;
            assert(calldata.len() == 3, Errors::ESCAPE_CALL);
            let recipient: ContractAddress = (*calldata.at(0)).try_into().unwrap();
            assert(recipient == self.vault.read(), Errors::ESCAPE_CALL);
        }
    }
}
