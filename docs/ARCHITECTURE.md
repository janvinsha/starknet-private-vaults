# Architecture and what is real

## Flow

```
 depositor ──(STRK20 withdraw to shadow account)──► shadow account ──deposit──► PrivateCopyVault
                                                                                  │ release_to_account
 leader ─► strategy server (guards, co-sign) ─► VaultAccount ─► STRK20 pool ─► PrivateSwapAnonymizer ─► swap venue
                                                                                  ▲
 anyone ─snapshot─► PrivateCopyVault ◄─submit_nav + proof─ guardian ◄─virtual OS proof─ NavReporter ◄─pool storage
```

## What is real and what stands in

| Piece | Status |
| --- | --- |
| Vault, vault account, anonymizer, Pragma adapter | Real contracts, tested with snforge |
| `privacy_invoke` shape and `OpenNoteDeposit` | Follow the published STRK20 anonymizer interface |
| STRK20 pool | The live pool (Sepolia `0x0254a6b2…0d91`, mainnet `0x040337b1…812a`). `MockPrivacyPool` stands in for tests with the same views and deposit rules |
| Note, nullifier, channel hashes | Match the published pool (`src/strk20/hashes.cairo`), pinned to TypeScript by shared vectors |
| NAV proof | `NavReporter` run in the virtual Starknet OS; the vault checks its message in `tx_info.proof_facts`, as the pool checks its own client actions. Tests set the facts with `cheat_proof_facts` |
| Pragma | Real interface; `MockPragma` in tests |
| Swap venue | `ISwapAdapter`; `MockSwapAdapter` in tests. Real: an AVNU or Ekubo adapter |
| Strategy server guards, planning, signing, storage | Real, unit-tested |
| Server note discovery | `Strk20NoteSource` refuses to run until indexer access is set up |
| Frontend private deposit | starknet.js `WalletAccountV6` STRK20 actions: withdraw to the depositor's shadow account and deposit from it in one proven transaction |

## Still needed from Starknet

1. **Proving for the NAV reporter.** Access to the virtual OS prover for a call to our own
   contract (`report_nav`), not only pool actions, and confirmation that the sequencer accepts
   its proof facts on an ordinary invoke to the vault.
2. **Screening.** Open-note deposits from our anonymizer need its screening policy set to
   exempt or delegated by the pool admin, or an attestation per deposit. Public deposits into
   the pool by the vault account need an attestation for it.
3. **Discovery.** Indexer access so the server can find the vault account's notes.
4. **Wallet support.** A Sepolia wallet with the STRK20 API, and confirmation that a
   `shadow_account_invoke` with no open notes is accepted.

## Deploying (from your own machine)

1. Deploy `PragmaOracleAdapter` and set feeds.
2. Deploy `NavReporter` with the pool's address.
3. Deploy `PrivateCopyVault` with the reporter and the hash of the vault account's pool key.
4. Deploy `VaultAccount` with the vault, pool, leader, guardian and escape keys, allowed
   tokens and the pool's trade entry points; then `initialize_vault_account` on the vault.
5. Register the vault account with the pool (a proven `register` action from its key).
6. Deploy `PrivateSwapAnonymizer` with the pool and a timelock as owner.
7. Start the server with the guardian key and the vault account's pool key in its environment.
