//! Proves what the private vault owns in the STRK20 pool, without showing it.
//!
//! The pool keeps notes and nullifiers in plain storage, and accepts client-side proofs made with
//! the virtual Starknet OS against a recent block. The NAV uses the same mechanism: the guardian
//! runs `report_nav` in the virtual OS against the block of the vault's latest snapshot, with the
//! vault account's private key and note openings as private inputs, and proves that run. The
//! proof's facts carry the hash of the message `report_nav` sends, which `submit_nav` checks.
//!
//! For every note it counts, `report_nav` checks against the pool's storage at that block that:
//!
//! - the note's channel runs to the vault account (its channel marker exists), so the vault owns
//! it, - the note exists, with the token claimed, and
//! - its nullifier, made with the vault account's key, is not written, so it is unspent.
//!
//! It also checks the private key is the one the vault account registered with the pool, then
//! prices notes plus public balances at the snapshot's prices.
//!
//! Soundness, not completeness: every counted note is real, owned and unspent, but the proof
//! cannot show that no note was left out, so a prover could only understate NAV. The holdings
//! commitment lets an auditor with the viewing key check the full list later.

#[starknet::contract]
pub mod NavReporter {
    use core::dict::{Felt252Dict, Felt252DictTrait};
    use core::num::traits::Zero;
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
    use starknet::syscalls::send_message_to_l1_syscall;
    use starknet::{ContractAddress, SyscallResultTrait};
    use crate::interfaces::nav_reporter::{INavReporter, NavReportInput};
    use crate::interfaces::private_vault::{
        IPrivateVaultDispatcher, IPrivateVaultDispatcherTrait, IPrivateVaultNavDispatcher,
        IPrivateVaultNavDispatcherTrait,
    };
    use crate::math;
    use crate::nav_hash::{holdings_commitment, nav_output, nullifier_key_hash, tokens_hash};
    use crate::strk20::hashes;
    use crate::strk20::objects::OPEN_NOTE_SALT;
    use crate::strk20::pool::{IPrivacyPoolViewsDispatcher, IPrivacyPoolViewsDispatcherTrait};

    pub mod Errors {
        pub const ZERO_POOL: felt252 = 'NAV: zero pool';
        pub const NO_SNAPSHOT: felt252 = 'NAV: no snapshot';
        pub const WRONG_TOKENS: felt252 = 'NAV: tokens not snapshot';
        pub const NOT_REGISTERED: felt252 = 'NAV: account not registered';
        pub const WRONG_KEY: felt252 = 'NAV: key is not the account key';
        pub const BAD_TOKEN_INDEX: felt252 = 'NAV: bad token index';
        pub const NOTE_ORDER: felt252 = 'NAV: notes out of order';
        pub const NOT_OWNED: felt252 = 'NAV: channel not to vault';
        pub const NOTE_NOT_FOUND: felt252 = 'NAV: note not found';
        pub const TOKEN_MISMATCH: felt252 = 'NAV: note token mismatch';
        pub const NOTE_SPENT: felt252 = 'NAV: note already spent';
    }

    #[storage]
    struct Storage {
        pool: ContractAddress,
    }

    #[constructor]
    fn constructor(ref self: ContractState, pool: ContractAddress) {
        assert(pool.is_non_zero(), Errors::ZERO_POOL);
        self.pool.write(pool);
    }

    #[abi(embed_v0)]
    impl NavReporterImpl of INavReporter<ContractState> {
        fn pool(self: @ContractState) -> ContractAddress {
            self.pool.read()
        }

        fn compute_nav(self: @ContractState, input: NavReportInput) -> Array<felt252> {
            self._compute(input)
        }

        fn report_nav(ref self: ContractState, input: NavReportInput) -> Array<felt252> {
            let output = self._compute(input);
            send_message_to_l1_syscall(0, output.span()).unwrap_syscall();
            output
        }
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn _compute(self: @ContractState, input: NavReportInput) -> Array<felt252> {
            let vault = IPrivateVaultDispatcher { contract_address: input.vault };
            let pool = IPrivacyPoolViewsDispatcher { contract_address: self.pool.read() };

            let snapshot = IPrivateVaultNavDispatcher { contract_address: input.vault }
                .latest_snapshot();
            assert(snapshot.epoch != 0, Errors::NO_SNAPSHOT);
            assert(tokens_hash(input.tokens) == snapshot.tokens_hash, Errors::WRONG_TOKENS);

            // The key must be the one the vault account registered, or its nullifiers would not
            // be the pool's and spent notes would look unspent.
            let account = vault.vault_account();
            let account_public_key = pool.get_public_key(account);
            assert(account_public_key.is_non_zero(), Errors::NOT_REGISTERED);
            assert(
                hashes::derive_public_key(input.owner_private_key) == account_public_key,
                Errors::WRONG_KEY,
            );

            let n_tokens = input.tokens.len();
            // Note sums per token index. Sums of u128 amounts always fit in a felt.
            let mut per_token: Felt252Dict<felt252> = Default::default();
            let mut previous_id: u256 = 0;
            let mut first = true;
            for note in input.notes {
                assert(*note.token_index < n_tokens, Errors::BAD_TOKEN_INDEX);
                let token = *input.tokens.at(*note.token_index).token;

                assert(
                    pool
                        .channel_exists(
                            hashes::channel_marker(
                                *note.channel_key, *note.sender, account, account_public_key,
                            ),
                        ),
                    Errors::NOT_OWNED,
                );

                let note_id = hashes::note_id(*note.channel_key, token, *note.index);
                // Strictly increasing note ids stop a note from being counted twice.
                let id_value: u256 = note_id.into();
                assert(first || id_value > previous_id, Errors::NOTE_ORDER);
                first = false;
                previous_id = id_value;

                let stored = pool.get_note(note_id);
                assert(stored.packed_value.is_non_zero(), Errors::NOTE_NOT_FOUND);
                let (salt, _) = hashes::unpack(stored.packed_value);
                if salt == OPEN_NOTE_SALT {
                    assert(stored.token == token, Errors::TOKEN_MISMATCH);
                }
                let amount = hashes::decode_note_amount(
                    stored.packed_value, *note.channel_key, token, *note.index,
                );

                let nullifier = hashes::nullifier(
                    *note.channel_key, token, *note.index, input.owner_private_key,
                );
                assert(!pool.nullifier_exists(nullifier), Errors::NOTE_SPENT);

                let key: felt252 = (*note.token_index).into();
                let current: u256 = per_token.get(key).into();
                let updated = current + amount.into();
                per_token.insert(key, updated.try_into().unwrap());
            }

            let mut nav: u256 = 0;
            let mut totals = array![];
            let mut t = 0;
            while t < n_tokens {
                let entry = input.tokens.at(t);
                let t_key: felt252 = t.into();
                let notes: u256 = per_token.get(t_key).into();
                let total = *entry.vault_balance + *entry.account_balance + notes;
                totals.append(total);
                nav += math::mul_div_down(total, *entry.price, *entry.scale);
                t += 1;
            }

            nav_output(
                input.vault,
                snapshot.epoch,
                snapshot.snapshot_hash,
                nav,
                holdings_commitment(input.tokens, totals.span(), input.holdings_salt),
                nullifier_key_hash(input.owner_private_key),
            )
        }
    }
}
