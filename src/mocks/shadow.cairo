//! A stand-in for StarkWare's shadow account anonymizer, with the same entry points the pool
//! calls (`privacy_compute`, `privacy_invoke_with_computation`) and the same view the vault calls
//! (`get_shadow_accounts`). It deploys `MockShadowAccount` directly instead of through Primer, so
//! addresses differ from the live anonymizer's, but they are derived the same way: from the
//! identity commitment as salt.

use starknet::ContractAddress;
use starknet::account::Call;
use crate::strk20::objects::OpenNoteDeposit;
use crate::strk20::shadow::OpenNote;

#[starknet::interface]
pub trait IMockShadowAnonymizer<TState> {
    fn privacy_compute(
        self: @TState, identity_key: felt252, dapp_name: felt252, nonce: felt252,
    ) -> felt252;
    fn privacy_invoke_with_computation(
        ref self: TState,
        identity_commitment: felt252,
        calls: Array<Call>,
        open_notes: Span<OpenNote>,
    ) -> (Span<OpenNoteDeposit>, Span<ContractAddress>);
    fn get_shadow_account(self: @TState, identity_commitment: felt252) -> ContractAddress;
}

#[starknet::interface]
pub trait IMockShadowAccount<TState> {
    fn execute(ref self: TState, calls: Array<Call>);
}

#[starknet::contract]
pub mod MockShadowAccount {
    use starknet::account::Call;
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
    use starknet::syscalls::call_contract_syscall;
    use starknet::{ContractAddress, SyscallResultTrait, get_caller_address};

    #[storage]
    struct Storage {
        anonymizer: ContractAddress,
    }

    #[constructor]
    fn constructor(ref self: ContractState) {
        self.anonymizer.write(get_caller_address());
    }

    #[abi(embed_v0)]
    impl ShadowImpl of super::IMockShadowAccount<ContractState> {
        fn execute(ref self: ContractState, calls: Array<Call>) {
            assert(get_caller_address() == self.anonymizer.read(), 'Shadow: not anonymizer');
            for call in calls {
                call_contract_syscall(call.to, call.selector, call.calldata).unwrap_syscall();
            }
        }
    }
}

#[starknet::contract]
pub mod MockShadowAnonymizer {
    use core::num::traits::Zero;
    use openzeppelin_interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
    use openzeppelin_utils::deployments::calculate_contract_address_from_deploy_syscall;
    use starknet::account::Call;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::syscalls::deploy_syscall;
    use starknet::{
        ClassHash, ContractAddress, SyscallResultTrait, get_caller_address, get_contract_address,
    };
    use crate::strk20::objects::OpenNoteDeposit;
    use crate::strk20::shadow::{
        CollectPolicy, IShadowAccountAnonymizer, OpenNote, ShadowAccountInfo,
        commitment_from_partial, partial_commitment,
    };
    use super::{IMockShadowAccountDispatcher, IMockShadowAccountDispatcherTrait};

    #[storage]
    struct Storage {
        pool: ContractAddress,
        shadow_class_hash: ClassHash,
        shadows: Map<felt252, ContractAddress>,
    }

    #[constructor]
    fn constructor(ref self: ContractState, pool: ContractAddress, shadow_class_hash: ClassHash) {
        self.pool.write(pool);
        self.shadow_class_hash.write(shadow_class_hash);
    }

    #[abi(embed_v0)]
    impl MockImpl of super::IMockShadowAnonymizer<ContractState> {
        fn privacy_compute(
            self: @ContractState, identity_key: felt252, dapp_name: felt252, nonce: felt252,
        ) -> felt252 {
            commitment_from_partial(partial_commitment(identity_key, dapp_name), nonce)
        }

        fn privacy_invoke_with_computation(
            ref self: ContractState,
            identity_commitment: felt252,
            calls: Array<Call>,
            open_notes: Span<OpenNote>,
        ) -> (Span<OpenNoteDeposit>, Span<ContractAddress>) {
            assert(get_caller_address() == self.pool.read(), 'Anon: not the pool');
            let mut shadow = self.shadows.read(identity_commitment);
            if shadow.is_zero() {
                let (deployed, _) = deploy_syscall(
                    self.shadow_class_hash.read(), identity_commitment, array![].span(), false,
                )
                    .unwrap_syscall();
                shadow = deployed;
                self.shadows.write(identity_commitment, shadow);
            }
            let mut before = array![];
            for note in open_notes {
                before
                    .append(IERC20Dispatcher { contract_address: *note.token }.balance_of(shadow));
            }
            IMockShadowAccountDispatcher { contract_address: shadow }.execute(calls);

            let anonymizer = get_contract_address();
            let pool = self.pool.read();
            let mut transfers = array![];
            let mut deposits = array![];
            let mut i = 0;
            for note in open_notes {
                let token = IERC20Dispatcher { contract_address: *note.token };
                let balance = token.balance_of(shadow);
                let collected = match *note.collect_policy {
                    CollectPolicy::All => balance,
                    CollectPolicy::Diff => balance - *before.at(i),
                    CollectPolicy::Exact(exact) => {
                        assert(balance >= exact.into(), 'INSUFFICIENT_BALANCE');
                        exact.into()
                    },
                };
                assert(collected.is_non_zero(), 'ZERO_BALANCE');
                let mut calldata = array![anonymizer.into()];
                collected.serialize(ref calldata);
                transfers
                    .append(
                        Call {
                            to: *note.token,
                            selector: selector!("transfer"),
                            calldata: calldata.span(),
                        },
                    );
                token.approve(pool, collected);
                deposits
                    .append(
                        OpenNoteDeposit {
                            note_id: *note.note_id,
                            token: *note.token,
                            amount: collected.try_into().unwrap(),
                        },
                    );
                i += 1;
            }
            IMockShadowAccountDispatcher { contract_address: shadow }.execute(transfers);
            let associated = if deposits.is_empty() {
                array![]
            } else {
                array![shadow]
            };
            (deposits.span(), associated.span())
        }

        fn get_shadow_account(
            self: @ContractState, identity_commitment: felt252,
        ) -> ContractAddress {
            self.shadows.read(identity_commitment)
        }
    }

    #[abi(embed_v0)]
    impl ViewsImpl of IShadowAccountAnonymizer<ContractState> {
        fn get_shadow_accounts(
            self: @ContractState,
            partial_commitment: felt252,
            start_nonce: u64,
            end_nonce: u64,
            until_undeployed: bool,
        ) -> Span<ShadowAccountInfo> {
            let deployer = get_contract_address();
            let mut result = array![];
            for nonce in start_nonce..end_nonce {
                let commitment = commitment_from_partial(partial_commitment, nonce.into());
                let stored = self.shadows.read(commitment);
                let is_deployed = stored.is_non_zero();
                if until_undeployed && !is_deployed {
                    break;
                }
                let address = if is_deployed {
                    stored
                } else {
                    calculate_contract_address_from_deploy_syscall(
                        commitment, self.shadow_class_hash.read(), array![].span(), deployer,
                    )
                };
                result.append(ShadowAccountInfo { nonce, address, is_deployed });
            }
            result.span()
        }
    }
}
