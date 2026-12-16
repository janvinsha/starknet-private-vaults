use starknet::ContractAddress;

#[starknet::interface]
pub trait IMockPrivacyPool<TState> {
    fn add_root(ref self: TState, root: felt252);
    /// Plays the pool's side of an anonymizer call: sends `amount_in` to `anonymizer`, calls
    /// `privacy_invoke` with `calldata`, then pulls each returned deposit into the pool and
    /// credits it to an open note.
    fn invoke_external(
        ref self: TState,
        anonymizer: ContractAddress,
        token_in: ContractAddress,
        amount_in: u256,
        calldata: Span<felt252>,
    ) -> Span<crate::strk20::objects::OpenNoteDeposit>;
    fn open_note_balance(self: @TState, note_id: felt252, token: ContractAddress) -> u256;
}

/// A minimal stand-in for the STRK20 privacy pool. It keeps a root set and reproduces the
/// three-step anonymizer call so the anonymizer can be tested end to end. It does no
/// cryptography and holds no real notes.
#[starknet::contract]
pub mod MockPrivacyPool {
    use openzeppelin_interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use starknet::syscalls::call_contract_syscall;
    use starknet::{ContractAddress, SyscallResultTrait, get_contract_address};
    use crate::strk20::objects::OpenNoteDeposit;
    use crate::strk20::pool::IPrivacyPoolRoots;

    #[storage]
    struct Storage {
        roots: Map<felt252, bool>,
        open_notes: Map<(felt252, ContractAddress), u256>,
    }

    #[abi(embed_v0)]
    impl RootsImpl of IPrivacyPoolRoots<ContractState> {
        fn is_known_root(self: @ContractState, root: felt252) -> bool {
            self.roots.read(root)
        }
    }

    #[abi(embed_v0)]
    impl MockImpl of super::IMockPrivacyPool<ContractState> {
        fn add_root(ref self: ContractState, root: felt252) {
            self.roots.write(root, true);
        }

        fn invoke_external(
            ref self: ContractState,
            anonymizer: ContractAddress,
            token_in: ContractAddress,
            amount_in: u256,
            calldata: Span<felt252>,
        ) -> Span<OpenNoteDeposit> {
            assert(
                IERC20Dispatcher { contract_address: token_in }.transfer(anonymizer, amount_in),
                'Pool: send failed',
            );
            let mut result = call_contract_syscall(
                anonymizer, selector!("privacy_invoke"), calldata,
            )
                .unwrap_syscall();
            let deposits = Serde::<Span<OpenNoteDeposit>>::deserialize(ref result)
                .expect('Pool: bad invoke result');
            let pool = get_contract_address();
            for deposit in deposits {
                let amount: u256 = (*deposit.amount).into();
                let pulled = IERC20Dispatcher { contract_address: *deposit.token }
                    .transfer_from(anonymizer, pool, amount);
                assert(pulled, 'Pool: pull failed');
                let key = (*deposit.note_id, *deposit.token);
                self.open_notes.write(key, self.open_notes.read(key) + amount);
            }
            deposits
        }

        fn open_note_balance(
            self: @ContractState, note_id: felt252, token: ContractAddress,
        ) -> u256 {
            self.open_notes.read((note_id, token))
        }
    }
}
