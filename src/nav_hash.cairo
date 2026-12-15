//! Hashing shared by the vault contract and the NAV program (`nav_program.cairo`). The program
//! calls these same functions, so the output it proves is the output the vault expects.

use core::poseidon::poseidon_hash_span;
use starknet::ContractAddress;

/// Number of felts in the NAV program's output.
pub const NAV_OUTPUT_LEN: u32 = 7;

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

/// The NAV program's output, in order:
/// `[epoch, snapshot_hash, pool_root, nav.low, nav.high, holdings_commitment, nk_hash]`.
pub fn nav_output(
    epoch: u64,
    snapshot_hash: felt252,
    pool_root: felt252,
    nav: u256,
    holdings_commitment: felt252,
    nullifier_key_hash: felt252,
) -> Array<felt252> {
    let mut output = array![epoch.into(), snapshot_hash, pool_root];
    append_u256(ref output, nav);
    output.append(holdings_commitment);
    output.append(nullifier_key_hash);
    output
}

/// The fact a registry records for `program_hash` producing `output`.
pub fn fact(program_hash: felt252, output: Span<felt252>) -> felt252 {
    poseidon_hash_span(array![program_hash, poseidon_hash_span(output)].span())
}
