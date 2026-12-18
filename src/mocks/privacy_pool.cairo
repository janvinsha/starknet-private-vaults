use starknet::ContractAddress;
use crate::strk20::actions::ClientAction;
use crate::strk20::objects::Note;

/// Test entry points for the mock pool.
#[starknet::interface]
pub trait IMockPrivacyPool<TState> {
    /// Runs a client transaction the way the live pool's `__execute__` does: asks `user_addr` to
    /// approve the single `compile_actions` call through `is_custom_signature_valid`, then
    /// applies `actions` in the pool's phase order. It does no proving and no screening.
    fn execute_client(
        ref self: TState,
        user_addr: ContractAddress,
        user_private_key: felt252,
        actions: Span<ClientAction>,
        signature: Span<felt252>,
    );
    /// Direct setters, for NAV reporter tests that build pool state by hand. They only work when
    /// the pool was deployed with `test_setters`, which the Sepolia demo pool never is.
    fn register(ref self: TState, user_addr: ContractAddress, private_key: felt252);
    fn open_channel(ref self: TState, channel_marker: felt252);
    fn write_note(ref self: TState, note_id: felt252, note: Note);
    fn use_note(ref self: TState, nullifier: felt252);
}

/// A stand-in for the STRK20 pool in local tests. It answers the live pool's views from plain
/// storage, validates client transactions the way the live pool does (SRC-5 check, then
/// `is_custom_signature_valid`), and applies actions with the live pool's main rules: notes are
/// written once, nullifiers once, open notes are filled once with the right token, and each
/// token's amounts in and out of a transaction must balance.
#[starknet::contract]
pub mod MockPrivacyPool {
    use core::dict::{Felt252Dict, Felt252DictTrait};
    use core::num::traits::Zero;
    use openzeppelin_interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
    use starknet::account::Call;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::syscalls::call_contract_syscall;
    use starknet::{ContractAddress, SyscallResultTrait, VALIDATED, get_contract_address};
    use crate::constants::ICUSTOM_SIGNATURE_VALIDATION_ID;
    use crate::strk20::actions::{ClientAction, identity_key};
    use crate::strk20::hashes::{
        channel_key, channel_marker, decode_note_amount, derive_public_key, encrypt_amount, note_id,
        nullifier, pack, unpack,
    };
    use crate::strk20::objects::{Note, OPEN_NOTE_SALT, OpenNoteDeposit};
    use crate::strk20::pool::IPrivacyPoolViews;

    #[storage]
    struct Storage {
        public_keys: Map<ContractAddress, felt252>,
        channels: Map<felt252, bool>,
        notes: Map<felt252, Note>,
        nullifiers: Map<felt252, bool>,
        test_setters: bool,
    }

    /// `test_setters` turns on the direct setters, for local tests only. The demo pool on Sepolia
    /// is deployed without them, so its state only changes through `execute_client`, which every
    /// pool user must sign for, like the live pool.
    #[constructor]
    fn constructor(ref self: ContractState, test_setters: bool) {
        self.test_setters.write(test_setters);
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
        fn execute_client(
            ref self: ContractState,
            user_addr: ContractAddress,
            user_private_key: felt252,
            actions: Span<ClientAction>,
            signature: Span<felt252>,
        ) {
            self._validate(user_addr, user_private_key, actions, signature);
            let user = user_addr;
            let key = user_private_key;
            // Per-token running balance: deposits and spent notes in, new notes and withdrawals
            // out. Must end at zero for every token touched.
            let mut balances: Felt252Dict<felt252> = Default::default();
            let mut touched: Array<ContractAddress> = array![];

            // The pool runs actions by phase, whatever order the client lists them in.
            for phase in 0..8_u8 {
                for action in actions {
                    let action = *action;
                    if phase_of(action) != phase {
                        continue;
                    }
                    match action {
                        ClientAction::SetViewingKey(_) => {
                            assert(self.public_keys.read(user).is_zero(), 'Pool: already set');
                            self.public_keys.write(user, derive_public_key(key));
                        },
                        ClientAction::OpenChannel(input) => {
                            let rpk = self.public_keys.read(input.recipient_addr);
                            assert(rpk.is_non_zero(), 'Pool: recipient unknown');
                            let ck = channel_key(user, key, input.recipient_addr, rpk);
                            let marker = channel_marker(ck, user, input.recipient_addr, rpk);
                            assert(!self.channels.read(marker), 'Pool: channel exists');
                            self.channels.write(marker, true);
                        },
                        ClientAction::OpenSubchannel(input) => {
                            let ck = channel_key(
                                user, key, input.recipient_addr, input.recipient_public_key,
                            );
                            let marker = channel_marker(
                                ck, user, input.recipient_addr, input.recipient_public_key,
                            );
                            assert(self.channels.read(marker), 'Pool: no channel');
                        },
                        ClientAction::Deposit(input) => {
                            IERC20Dispatcher { contract_address: input.token }
                                .transfer_from(user, get_contract_address(), input.amount.into());
                            add(ref balances, ref touched, input.token, input.amount.into());
                        },
                        ClientAction::UseNote(input) => {
                            let id = note_id(input.channel_key, input.token, input.index);
                            let note = self.notes.read(id);
                            assert(note.packed_value.is_non_zero(), 'Pool: note not found');
                            let null = nullifier(input.channel_key, input.token, input.index, key);
                            assert(!self.nullifiers.read(null), 'Pool: note spent');
                            self.nullifiers.write(null, true);
                            let amount = decode_note_amount(
                                note.packed_value, input.channel_key, input.token, input.index,
                            );
                            add(ref balances, ref touched, input.token, amount.into());
                        },
                        ClientAction::CreateEncNote(input) => {
                            assert(input.salt > OPEN_NOTE_SALT, 'Pool: bad salt');
                            let ck = channel_key(
                                user, key, input.recipient_addr, input.recipient_public_key,
                            );
                            let id = note_id(ck, input.token, input.index);
                            assert(self.notes.read(id).packed_value.is_zero(), 'Pool: note exists');
                            let enc = encrypt_amount(
                                input.amount, input.salt, ck, input.token, input.index,
                            );
                            self
                                .notes
                                .write(
                                    id,
                                    Note {
                                        packed_value: pack(input.salt, enc), token: Zero::zero(),
                                    },
                                );
                            add(ref balances, ref touched, input.token, -input.amount.into());
                        },
                        ClientAction::CreateOpenNote(input) => {
                            let ck = channel_key(
                                user, key, input.recipient_addr, input.recipient_public_key,
                            );
                            let id = note_id(ck, input.token, input.index);
                            assert(self.notes.read(id).packed_value.is_zero(), 'Pool: note exists');
                            self
                                .notes
                                .write(
                                    id,
                                    Note {
                                        packed_value: pack(OPEN_NOTE_SALT, 0), token: input.token,
                                    },
                                );
                        },
                        ClientAction::Withdraw(input) => {
                            IERC20Dispatcher { contract_address: input.token }
                                .transfer(input.to_addr, input.amount.into());
                            add(ref balances, ref touched, input.token, -input.amount.into());
                        },
                        ClientAction::InvokeExternal(_) => panic!("Pool mock: no InvokeExternal"),
                        ClientAction::ComputeAndInvoke(input) => {
                            let mut compute = array![
                                identity_key(user, key, input.contract_address),
                            ];
                            compute.append_span(input.compute_additional_data);
                            let result = call_contract_syscall(
                                input.contract_address,
                                selector!("privacy_compute"),
                                compute.span(),
                            )
                                .unwrap_syscall();
                            let mut invoke = array![];
                            invoke.append_span(result);
                            invoke.append_span(input.invoke_additional_data);
                            let mut returned = call_contract_syscall(
                                input.contract_address,
                                selector!("privacy_invoke_with_computation"),
                                invoke.span(),
                            )
                                .unwrap_syscall();
                            let (deposits, _): (Span<OpenNoteDeposit>, Span<ContractAddress>) =
                                Serde::deserialize(
                                ref returned,
                            )
                                .expect('Pool: bad invoke result');
                            self._apply_deposits(input.contract_address, deposits);
                        },
                    }
                }
            }
            for token in touched {
                assert(balances.get(token.into()) == 0, 'Pool: unbalanced');
            }
        }

        fn register(ref self: ContractState, user_addr: ContractAddress, private_key: felt252) {
            assert(self.test_setters.read(), 'Pool: test setters off');
            self.public_keys.write(user_addr, derive_public_key(private_key));
        }

        fn open_channel(ref self: ContractState, channel_marker: felt252) {
            assert(self.test_setters.read(), 'Pool: test setters off');
            self.channels.write(channel_marker, true);
        }

        fn write_note(ref self: ContractState, note_id: felt252, note: Note) {
            assert(self.test_setters.read(), 'Pool: test setters off');
            self.notes.write(note_id, note);
        }

        fn use_note(ref self: ContractState, nullifier: felt252) {
            assert(self.test_setters.read(), 'Pool: test setters off');
            assert(!self.nullifiers.read(nullifier), 'Pool: nullifier exists');
            self.nullifiers.write(nullifier, true);
        }
    }

    fn phase_of(action: ClientAction) -> u8 {
        match action {
            ClientAction::SetViewingKey(_) => 0,
            ClientAction::OpenChannel(_) => 1,
            ClientAction::OpenSubchannel(_) => 2,
            ClientAction::Deposit(_) => 3,
            ClientAction::UseNote(_) => 4,
            ClientAction::CreateEncNote(_) => 5,
            ClientAction::CreateOpenNote(_) => 5,
            ClientAction::Withdraw(_) => 6,
            ClientAction::InvokeExternal(_) => 7,
            ClientAction::ComputeAndInvoke(_) => 7,
        }
    }

    fn add(
        ref balances: Felt252Dict<felt252>,
        ref touched: Array<ContractAddress>,
        token: ContractAddress,
        delta: felt252,
    ) {
        let key: felt252 = token.into();
        let current = balances.get(key);
        let mut seen = false;
        for t in touched.span() {
            if *t == token {
                seen = true;
            }
        }
        if !seen {
            touched.append(token);
        }
        let updated = current + delta;
        // A balance that goes negative wraps to a huge felt: the client spent more than it had.
        let as_u256: u256 = updated.into();
        assert(as_u256.high == 0, 'Pool: overspent');
        balances.insert(key, updated);
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn _validate(
            self: @ContractState,
            user_addr: ContractAddress,
            user_private_key: felt252,
            actions: Span<ClientAction>,
            signature: Span<felt252>,
        ) {
            let mut calldata = array![user_addr.into(), user_private_key];
            actions.serialize(ref calldata);
            let calls = array![
                Call {
                    to: get_contract_address(),
                    selector: selector!("compile_actions"),
                    calldata: calldata.span(),
                },
            ];
            let supported = call_contract_syscall(
                user_addr,
                selector!("supports_interface"),
                array![ICUSTOM_SIGNATURE_VALIDATION_ID].span(),
            )
                .unwrap_syscall();
            assert(*supported.at(0) == 1, 'Pool: no custom validation');
            let mut args = array![];
            calls.span().serialize(ref args);
            let no_data: Span<felt252> = array![].span();
            no_data.serialize(ref args);
            signature.serialize(ref args);
            let result = call_contract_syscall(
                user_addr, selector!("is_custom_signature_valid"), args.span(),
            )
                .unwrap_syscall();
            assert(*result.at(0) == VALIDATED, 'Pool: not validated');
        }

        fn _apply_deposits(
            ref self: ContractState, anonymizer: ContractAddress, deposits: Span<OpenNoteDeposit>,
        ) {
            let pool = get_contract_address();
            for deposit in deposits {
                let OpenNoteDeposit { note_id, token, amount } = *deposit;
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
        }
    }
}
