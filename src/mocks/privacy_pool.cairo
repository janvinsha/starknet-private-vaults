use starknet::ContractAddress;
use crate::strk20::objects::{Note, OpenNoteDeposit};

/// Test setters for the mock pool. On the live pool these states only change through proven
/// client actions.
#[starknet::interface]
pub trait IMockPrivacyPool<TState> {
    /// `SetViewingKey`: registers `user_addr` with the public key of `private_key`.
    fn register(ref self: TState, user_addr: ContractAddress, private_key: felt252);
    /// `OpenChannel`: records the channel marker.
    fn open_channel(ref self: TState, channel_marker: felt252);
    /// `CreateEncNote` / `CreateOpenNote`, or a filled open note: writes a note.
    fn write_note(ref self: TState, note_id: felt252, note: Note);
    /// `UseNote`: writes a nullifier.
    fn use_note(ref self: TState, nullifier: felt252);
    /// Plays the pool's side of an `InvokeExternal` action: sends `amount_in` to `anonymizer`
    /// (the `Withdraw` before the invoke), calls `privacy_invoke`, then applies each returned
    /// deposit with the live pool's rules.
    fn invoke_external(
        ref self: TState,
        anonymizer: ContractAddress,
        token_in: ContractAddress,
        amount_in: u256,
        calldata: Span<felt252>,
    ) -> Span<OpenNoteDeposit>;
}

/// A stand-in for the STRK20 pool in local tests. It answers the same views as the live pool
/// (`channel_exists`, `get_note`, `nullifier_exists`, `get_public_key`) from plain storage, and
/// applies anonymizer deposits with the live pool's checks: the open note must exist, be empty,
/// and hold the same token. It does no proving and no screening.
#[starknet::contract]
pub mod MockPrivacyPool {
    use core::num::traits::Zero;
    use openzeppelin_interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use starknet::syscalls::call_contract_syscall;
    use starknet::{ContractAddress, SyscallResultTrait, get_contract_address};
    use crate::strk20::hashes::{derive_public_key, pack, unpack};
    use crate::strk20::objects::{Note, OPEN_NOTE_SALT, OpenNoteDeposit};
    use crate::strk20::pool::IPrivacyPoolViews;

    #[storage]
    struct Storage {
        public_keys: Map<ContractAddress, felt252>,
        channels: Map<felt252, bool>,
        notes: Map<felt252, Note>,
        nullifiers: Map<felt252, bool>,
    }

    #[abi(embed_v0)]
    impl ViewsImpl of IPrivacyPoolViews<ContractState> {
        fn channel_exists(self: @ContractState, channel_marker: felt252) -> bool {
            self.channels.read(channel_marker)
        }

        fn get_note(self: @ContractState, note_id: felt252) -> Note {
            self.notes.read(note_id)
        }

        fn nullifier_exists(self: @ContractState, nullifier: felt252) -> bool {
            self.nullifiers.read(nullifier)
        }

        fn get_public_key(self: @ContractState, user_addr: ContractAddress) -> felt252 {
            self.public_keys.read(user_addr)
        }
    }

    #[abi(embed_v0)]
    impl MockImpl of super::IMockPrivacyPool<ContractState> {
        fn register(ref self: ContractState, user_addr: ContractAddress, private_key: felt252) {
            self.public_keys.write(user_addr, derive_public_key(private_key));
        }

        fn open_channel(ref self: ContractState, channel_marker: felt252) {
            self.channels.write(channel_marker, true);
        }

        fn write_note(ref self: ContractState, note_id: felt252, note: Note) {
            self.notes.write(note_id, note);
        }

        fn use_note(ref self: ContractState, nullifier: felt252) {
            assert(!self.nullifiers.read(nullifier), 'Pool: nullifier exists');
            self.nullifiers.write(nullifier, true);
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
            assert(result.is_empty(), 'Pool: bad invoke result');
            let pool = get_contract_address();
            for deposit in deposits {
                let OpenNoteDeposit { note_id, token, amount } = *deposit;
                assert(token.is_non_zero(), 'Pool: zero token');
                assert(amount.is_non_zero(), 'Pool: zero amount');
                let note = self.notes.read(note_id);
                assert(note.packed_value.is_non_zero(), 'Pool: note not found');
                let (salt, current) = unpack(note.packed_value);
                assert(salt == OPEN_NOTE_SALT, 'Pool: note not open');
                assert(current.is_zero(), 'Pool: note already deposited');
                assert(token == note.token, 'Pool: token mismatch');
                self
                    .notes
                    .write(note_id, Note { packed_value: pack(OPEN_NOTE_SALT, amount), token });
                let pulled = IERC20Dispatcher { contract_address: token }
                    .transfer_from(anonymizer, pool, amount.into());
                assert(pulled, 'Pool: pull failed');
            }
            deposits
        }
    }
}
