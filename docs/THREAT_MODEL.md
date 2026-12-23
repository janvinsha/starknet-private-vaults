# Threat model

What a private vault defends against, how, and what it does not cover. "Chain" means a check in a
contract; "service" means a check in the guardian service, which whoever holds the guardian key
can skip.

## Who could take what

| Who                        | Wants to                        | Stopped by                                                                                                                                                |
| -------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outside observer           | Learn holdings or trades        | STRK20 notes; each trade runs from a fresh shadow account; the shared trade guard takes no vault address; NAV output reveals only the total               |
| Leader                     | Trade at bad prices to a friend | Guardian co-signature (service); slippage limit against Pragma at signing and again at execution (chain); per-trade size limit (chain); loss stop (chain) |
| Leader                     | Exit before losses show         | Locked stake can't be transferred or queued for withdrawal while the vault runs (chain)                                                                   |
| Leader + guardian together | Drain through bad trades        | Every trade is bounded by the slippage and size limits; the loss stop halts trading for good. Each trade can still lose up to the slippage limit          |
| Leader + guardian together | Send notes elsewhere            | The vault approves only actions whose notes, channels and withdrawals go to itself, plus one guarded trade; external invokes are refused (chain)          |
| Guardian alone             | Withhold withdrawals            | Escape hatch after `escape_delay`; either signer alone can unshield to the vault (chain)                                                                  |
| Guardian alone             | Overpay a friend's withdrawal   | Payout must be within `payout_tolerance` of what is owed (chain)                                                                                          |
| Prover                     | Overstate NAV                   | Every counted note is read from pool storage at the snapshot block, owned and unspent; the key is pinned by hash (chain)                                  |
| Prover                     | Understate NAV                  | Not prevented by the proof. The holdings commitment and the viewing key let an auditor check later                                                        |
| Depositor                  | Buy in at a stale price         | Deposits need a fresh checkpoint after the first proof; withdrawals are priced forward (chain)                                                            |
| Depositor                  | Donate to skew the share price  | Virtual shares and assets offset (chain)                                                                                                                  |
| Anyone                     | Change a vault's rules          | Nothing changes after creation; the factory has no owner                                                                                                  |
| Oracle failure             | Mis-price snapshots or trades   | Staleness and source-count checks stop the action instead of mispricing it (chain)                                                                        |

## Keys

- **Leader key**: the leader's wallet. It signs SNIP-12 approvals of pool actions; alone it can
  only move the vault's own notes and unshield to the vault.
- **Guardian key**: the guardian service's account. Same powers as the leader alone, plus serving
  withdrawals and confirming the unshield in escape mode.
- **Pool key**: opens the vault's notes and makes their nullifiers. Made in the leader's browser
  and given to the guardian; the vault stores only its hash. It cannot spend anything by itself,
  because the pool asks the vault, and the vault asks for signatures. If every copy is lost the
  notes cannot be moved.
- **Viewing key**: registered once with the pool, which escrows it for the pool's auditor.

The service never logs the guardian key, stores state with owner-only file permissions, needs a
bearer token on every request and refuses requests over 16 KB.

## Known limits

1. **Proof completeness.** The NAV proof cannot show that no note was left out. Mitigation: the
   guardian proves, the holdings commitment, the viewing key, optional caps.
2. **Collusion.** Leader and guardian together can trade within the slippage and size limits.
   Mitigation: loss stop, caps, a guardian run by a different party from the leader.
3. **Pool format.** The vault decodes the pool's actions with copied types. If STRK20 changes its
   formats, `src/strk20/` must follow; the vectors catch drift.
4. **Duplicate check.** The trade guard's check of output against the oracle mostly repeats the
   vault's check at signing; it matters only if prices move between signing and execution.
5. **Withdrawal latency.** Withdrawals wait for the next proven checkpoint and for public
   liquidity. The escape hatch bounds the wait.
6. **Public shares.** Share balances are an ordinary ERC20. Depositors who want privacy deposit
   from a shadow account.
7. **Price snapshots.** NAV uses one Pragma price per token per epoch.

## Out of scope

Bugs in STRK20, the anonymizer, Stwo, the virtual OS prover, the sequencer's proof check, Pragma
or the DEX; front-end supply-chain attacks; the depositor's own wallet security.
