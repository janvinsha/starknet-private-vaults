# Threat model

What the private vault defends against, how, and what it does not cover. "Chain" means a
check in a contract; "server" means a check in the strategy server, which an attacker who
controls the guardian key can skip.

## Assets and who could take them

| Who | Wants to | Stopped by |
| --- | --- | --- |
| Outside observer | Learn holdings or trades | STRK20 notes; anonymizer only ever called by the pool; NAV output reveals only the total |
| Leader | Trade at bad prices to an accomplice | Guardian co-signature (server guards); anonymizer oracle floor and size cap (chain); loss stop (chain) |
| Leader | Exit before losses show | Locked stake can't move (chain) |
| Leader + guardian together | Drain through bad trades | Anonymizer floor and cap bound each trade; loss stop halts after a proven drawdown; caps bound the total at risk. Not fully prevented. |
| Guardian alone | Withhold withdrawals | Escape hatch after `escape_delay` (chain) |
| Guardian alone | Overpay a friend's withdrawal | Payout must be within `payout_tolerance` of owed (chain) |
| Prover | Overstate NAV | Every counted note read from the pool's storage at the snapshot block, owned and unspent; key pinned by hash (chain) |
| Prover | Understate NAV | Not prevented by the proof. Guardian runs the prover; holdings commitment lets an auditor check later |
| Depositor | Buy in at a stale price | Deposits need a fresh checkpoint (chain); forward pricing for withdrawals (chain) |
| Depositor | Donate to skew share price | Virtual shares and assets offset (chain) |
| Owner | Change rules under depositors | Timelock of at least a day, visible on chain |
| Oracle failure | Mis-price snapshots or swaps | Pragma adapter checks staleness and source count (chain) |

## Keys

- **Leader key**: one half of the vault-account signature. Losing it alone moves nothing.
- **Guardian key**: the other half, and the vault's operator role. Lives in the server. A
  leaked guardian key with the leader's cooperation is the worst case above.
- **Escape key**: optional third key that can only unshield and return funds in escape mode.
- **Vault account pool key**: the key the vault account registered with the pool. It opens the
  account's notes and makes their nullifiers, so it is needed to prove notes are unspent. Spending
  still needs the account's leader and guardian signatures. Its hash is pinned in the vault.

The server never logs the guardian or pool key, stores state with owner-only file
permissions, and refuses requests over 16 KB.

## Known limits

1. **Proof completeness.** The NAV proof cannot show no note was omitted. Mitigation: the
   guardian, not the leader, proves; the holdings commitment; caps while the vault is young.
2. **Collusion.** Leader and guardian together can trade within the anonymizer's floor and
   size cap. Mitigation: loss stop, caps, guardian run by a different party from the leader.
3. **Pool format and proof facts.** The note, nullifier and channel hashes follow the published
   STRK20 pool (`V1` tags), and the NAV proof uses the same proof facts the pool reads. If
   STRK20 changes either, the reporter and `src/strk20/` must follow. The proof covers state at
   the end of the snapshot block, so a note spent later in that block, after the snapshot, still
   counts once; public balances are fixed by the snapshot itself.
4. **Trade detection in the account.** The account blocks calls listed as trades. Which pool
   entry points count as trades is configured at deployment from the published pool ABI.
5. **Withdrawal latency.** Withdrawals wait for the next proven checkpoint and for public
   liquidity. The escape hatch bounds the wait.
6. **Price snapshots.** NAV uses one oracle price per token per epoch. Manipulating Pragma's
   median at that moment is costly but not impossible; source and staleness checks help.

## Out of scope

Bugs in STRK20, Stwo, the virtual OS prover, the sequencer's proof check, Pragma or the swap venue; front-end supply-chain attacks;
the depositor's own wallet security.
