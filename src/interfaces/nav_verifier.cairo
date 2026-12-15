/// A registry of verified STARK facts, in the style of Herodotus Integrity and SHARP.
///
/// A fact is `poseidon(program_hash, poseidon(program_output))`. The registry records a fact
/// once it has checked a STARK proof that the program with that hash ran and produced that
/// output. The vault never verifies proofs itself; it asks the registry whether the NAV program
/// produced the output it is about to accept.
#[starknet::interface]
pub trait INavFactRegistry<TState> {
    fn is_valid_fact(self: @TState, fact: felt252) -> bool;
}
