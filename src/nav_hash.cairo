//! Hashing shared by the vault contract and its NAV reporter (`nav_reporter.cairo`). The reporter
//! calls these same functions, so the message it proves is the message the vault expects.

use core::poseidon::poseidon_hash_span;
use starknet::ContractAddress;

/// Number of felts in the NAV reporter's message.
pub const NAV_OUTPUT_LEN: u32 = 7;
pub const NULLIFIER_KEY_TAG: felt252 = 'PV_NK';

/// One tracked token's price and public balances at a snapshot.
#[derive(Copy, Drop, Debug, PartialEq, Serde)]
pub struct TokenSnapshot {
    pub token: ContractAddress,
    /// `10 ** decimals` of the token: the amount `price` refers to.
    pub scale: u256,
    /// Value of `scale` units of the token, in base asset units.
    pub price: u256,
    /// Balance held publicly by the vault contract.
    pub vault_balance: u256,
    /// Balance held publicly by the vault account.
    pub account_balance: u256,
}

/// Appends a u256 as its low and high halves.
pub fn append_u256(ref data: Array<felt252>, value: u256) {
    data.append(value.low.into());
    data.append(value.high.into());
}

/// `poseidon(n, token_0, scale_0, price_0, vault_balance_0, account_balance_0, ...)`, with each
/// u256 written as low then high.
pub fn tokens_hash(tokens: Span<TokenSnapshot>) -> felt252 {
    let mut data = array![tokens.len().into()];
    for entry in tokens {
        data.append((*entry.token).into());
        append_u256(ref data, *entry.scale);
        append_u256(ref data, *entry.price);
        append_u256(ref data, *entry.vault_balance);
        append_u256(ref data, *entry.account_balance);
    }
    poseidon_hash_span(data.span())
}

/// `poseidon(epoch, total_supply, tokens_hash)`.
pub fn snapshot_hash(epoch: u64, total_supply: u256, tokens_hash: felt252) -> felt252 {
    let mut data = array![epoch.into()];
    append_u256(ref data, total_supply);
    data.append(tokens_hash);
    poseidon_hash_span(data.span())
}

/// The NAV reporter's L2-to-L1 message, in order:
/// `[vault, epoch, snapshot_hash, nav.low, nav.high, holdings_commitment, nk_hash]`.
pub fn nav_output(
    vault: ContractAddress,
    epoch: u64,
    snapshot_hash: felt252,
    nav: u256,
    holdings_commitment: felt252,
    nullifier_key_hash: felt252,
) -> Array<felt252> {
    let mut output = array![vault.into(), epoch.into(), snapshot_hash];
    append_u256(ref output, nav);
    output.append(holdings_commitment);
    output.append(nullifier_key_hash);
    output
}

/// `poseidon('PV_NK', key)`: what the vault stores in place of the vault account's pool key.
pub fn nullifier_key_hash(nullifier_key: felt252) -> felt252 {
    poseidon_hash_span(array![NULLIFIER_KEY_TAG, nullifier_key].span())
}

/// `poseidon(n, token_0, total_0.low, total_0.high, ..., salt)`: the vault's holdings per token,
/// committed with a salt so depositors and auditors can open it.
pub fn holdings_commitment(
    tokens: Span<TokenSnapshot>, totals: Span<u256>, salt: felt252,
) -> felt252 {
    let mut data = array![tokens.len().into()];
    let mut i = 0;
    while i < tokens.len() {
        data.append((*tokens.at(i).token).into());
        append_u256(ref data, *totals.at(i));
        i += 1;
    }
    data.append(salt);
    poseidon_hash_span(data.span())
}
