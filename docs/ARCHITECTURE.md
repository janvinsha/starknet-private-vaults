# Architecture

## Flow

```
 leader ──create_vault──► VaultFactory ──deploys──► PrivateVault (leader, guardian, pool key hash, fixed terms)

 depositor ──deposit (wallet or STRK20 shadow account)──► PrivateVault ──shield (leader + guardian)──► STRK20 pool notes

 leader ─► guardian service (checks, co-sign) ─► STRK20 pool ─► vault approves (is_custom_signature_valid)
                                                   │
                                                   └─► anonymizer ─► fresh shadow account:
                                                         TradeGuard.begin ─► DEX router ─► TradeGuard.end
                                                         └─► bought token collected into a new vault note

 anyone ─snapshot─► PrivateVault ◄─submit_nav + proof─ guardian ◄─virtual OS proof─ NavReporter ◄─ pool storage
```

## What every piece is

| Piece                     | Status                                                                                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PrivateVault`            | Real contract, tested with snforge. It is the pool user itself: no separate vault account                                                                             |
| `VaultFactory`            | Real. No owner, no admin functions; terms are fixed per vault at creation                                                                                             |
| `NavReporter`             | Real. Run in the virtual Starknet OS; the vault checks its message in `tx_info.proof_facts`, as the pool checks its own client actions                                |
| `TradeGuard`              | Real. Shared by every vault and takes no vault address, so using it does not reveal which vault trades                                                                |
| STRK20 pool               | Starknet's live pool (Sepolia `0x0254a6b2…0d91`). `MockPrivacyPool` stands in for tests with the same views, actions and validation call                              |
| Shadow-account anonymizer | StarkWare's live anonymizer (Sepolia `0x010a2285…b147`). `MockShadowAnonymizer` stands in for tests and deploys the shadow account directly                           |
| Pool formats              | Actions, note, nullifier and channel hashes, proof facts and the custom validation call follow `starkware-libs/starknet-privacy` at `11664fb`, pinned by vectors      |
| Pragma                    | Real interface with staleness and source checks; `MockPragma` in tests and on Sepolia                                                                                 |
| DEX                       | Any router the factory lists; `MockDex` in tests and on Sepolia                                                                                                       |
| Guardian service          | Checks, trade planning, SNIP-12 co-signing, withdrawals, NAV inputs, disclosures, statements: real and unit-tested. Reading the vault's notes waits on indexer access |
| App                       | Explorer, vault pages, create, lead, verify. Private deposits use the wallet's STRK20 API through the depositor's shadow account                                      |

## Still needed from Starknet

1. **Proving.** Confirmation that a self-hosted SNIP-36 virtual-OS proof of our own contract call
   (`report_nav`) is accepted on an ordinary invoke to the vault. Our prover run is untested.
2. **Screening.** The vault's public deposits into the pool need a screening attestation for the
   vault, and the anonymizer's settlement may need one for each trade.
3. **Discovery.** Indexer access so the guardian service can find the vault's notes.
4. **Wallets.** A Sepolia wallet with the STRK20 API for private deposits.
5. **Enclave.** Not public yet; confidential composition uses the pool and shadow accounts until
   it is.

## Deploying

`scripts/deploy/deploy.mjs` does all of this from an sncast account:

1. Publish `PrivateVault`, `VaultFactory`, `NavReporter`, `TradeGuard` (and the test helpers).
2. Deploy `TradeGuard` with the Pragma settings and token feeds, and `NavReporter` with the pool.
3. Deploy `VaultFactory` with the vault class, the pool, the anonymizer, the guard, the reporter,
   the Pragma settings, the DEX routers and the allowed tokens.
4. Any wallet can then create a vault. Before trading, the leader and guardian register the
   vault's viewing key with the pool and shield its deposits (both proven pool transactions).
5. Run the guardian service with the guardian key.
