# Architecture and what is real

## Flow

```
 depositor ──(STRK20 withdraw to shadow account)──► shadow account ──deposit──► PrivateCopyVault
                                                                                  │ release_to_account
 leader ─► strategy server (guards, co-sign) ─► VaultAccount ─► STRK20 pool ─► PrivateSwapAnonymizer ─► swap venue
                                                                                  ▲
 anyone ─snapshot─► PrivateCopyVault ◄─submit_nav─ guardian ◄─proof─ NAV program (Stwo) ◄─notes─ viewing key
```

## What is real and what stands in

| Piece | Status |
| --- | --- |
| Vault, vault account, anonymizer, Pragma adapter | Real contracts, tested with snforge |
| `privacy_invoke` shape and `OpenNoteDeposit` | Follow the published STRK20 anonymizer interface |
| STRK20 pool | `MockPrivacyPool` stands in: a root set and the three-step anonymizer call |
| Pool root check | `IPrivacyPoolRoots::is_known_root` is our seam; adapt to the pool's real root view |
| Note, nullifier and tree formats | Modelled in `nav_program.cairo`; replace with STRK20's when published |
| Proof verification | `INavFactRegistry` seam; `MockNavFactRegistry` in tests. Real: Integrity or SHARP fact registry |
| NAV program | Real Cairo program; the executable wrapper in `nav_program/` runs with `scarb execute`, and its output matches the server's to the felt (`nav_program/fixtures`). A full Stwo proof has not been made yet: it needs more memory than a small CI machine |
| Pragma | Real interface; `MockPragma` in tests |
| Swap venue | `ISwapAdapter`; `MockSwapAdapter` in tests. Real: an AVNU or Ekubo adapter |
| Strategy server guards, planning, signing, storage | Real, unit-tested |
| Server note discovery | `Strk20NoteSource` refuses to run until the SDK's discovery API is public |
| Frontend private deposit | Uses the starknet.js STRK20 Wallet API through a small checked interface |

## Deploying (later, from your own machine)

1. Deploy `PragmaOracleAdapter` and set feeds.
2. Deploy `PrivateCopyVault` with the pool, verifier, program hash and nullifier-key hash.
3. Deploy `VaultAccount` with the vault, pool, leader, guardian and escape keys, allowed
   tokens and the pool's trade entry points; then `initialize_vault_account` on the vault.
4. Deploy `PrivateSwapAnonymizer` with a timelock as owner.
5. Start the server with the guardian key and viewing key in its environment.
