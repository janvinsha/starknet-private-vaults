//! Runs the private vault's NAV program as a provable Cairo executable.
//!
//! ```
//! scarb execute --arguments-file input.json --print-program-output
//! scarb prove --execution-id <id>
//! ```
//!
//! The program logic lives in `private_vaults::nav_program` so the contract tests exercise the
//! exact code that gets proven.

use private_vaults::nav_program::{NavInput, NavOutput, run};

#[executable]
fn main(input: NavInput) -> NavOutput {
    run(input)
}
