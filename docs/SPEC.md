# Private copy-trading vault: specification

This is the private version of the copy-trading vault. A leader trades a pool of depositors'
money; depositors share the result. Unlike the public vault, nobody outside can see what the
vault holds or what the leader trades. Depositors still get a track record they can trust,
because every NAV figure comes with a proof the sequencer checks, the same kind of client-side
proof the STRK20 pool itself accepts.

## Parts

| Part | Where | Job |
| --- | --- | --- |
| `PrivateCopyVault` | `src/private_vault.cairo` | Shares, deposits, withdrawal queue, NAV checkpoints, track record, guards, timelock, escape hatch |
| `VaultAccount` | `src/vault_account.cairo` | Owns the vault's privacy-pool notes; leader + guardian co-sign; fixed call policy |
| `PrivateSwapAnonymizer` | `src/anonymizer.cairo` | Swap helper the STRK20 pool calls inside a private transaction; price floor, allow-list, size cap |
| `PragmaOracleAdapter` | `src/oracles/pragma.cairo` | Token-to-token quotes from Pragma USD medians, with staleness and source checks |
| `NavReporter` | `src/nav_reporter.cairo` | Reads the pool's notes and nullifiers, run in the virtual Starknet OS so its NAV message can be proven without revealing the notes |
| Strategy server | `server/` | Holds the vault account's pool key and the guardian key; checks guards; plans trades and withdrawals; builds NAV inputs |
| Frontend | `web/src/app/private/` | Track record, pool status, private deposit and withdrawal through the depositor's STRK20 shadow account |

## Roles

- **Owner**: proposes configuration changes, which wait out the timelock (1 to 30 days).
- **Leader**: picks trades; signs vault-account transactions; must keep a locked stake.
- **Guardian**: the strategy server. Co-signs vault-account transactions only when guards
  pass; moves public funds to the vault account; fulfils withdrawals.
- **Anyone**: takes NAV snapshots, submits proven NAV, opens the escape hatch when a
  withdrawal is overdue.

## Pricing: snapshot, prove, submit

1. `snapshot()` (anyone, at least `min_epoch_interval` after the last one) accrues the
   management fee, records the share supply and, for each tracked token, its scale, oracle
   price in the base asset, and the public balances of the vault and the vault account. It
   stores `snapshot_hash` and emits every value so a prover can rebuild it.
2. The guardian runs `NavReporter.report_nav` in the virtual Starknet OS against the block of
   the snapshot, with the vault account's private key and note openings as private inputs, and
   proves that run. The run reads the pool's storage at that block and sends one L2-to-L1
   message: `[vault, epoch, snapshot_hash, nav.low, nav.high, holdings_commitment,
   nullifier_key_hash]`.
3. `submit_nav(report)` (anyone, with that proof attached to the transaction) reads the proof
   facts from `tx_info`, checks they come from the virtual OS and that the proof's base block
   is the snapshot's block, rebuilds the seven-felt message from the report and the stored
   snapshot, and checks its hash, sent from the vault's `nav_reporter`, is among the proven
   messages. It then stores a checkpoint and updates the track record.

A new snapshot waits until the previous one is proven, unless that proof is more than
`max_nav_age` late, so pricing never silently skips an epoch.

### What the NAV report proves

For each note it counts, against the pool's storage at the snapshot block: the channel the
note came through runs to the vault account (its channel marker exists), the note exists with
the token claimed, and its nullifier, made with the vault account's key, is not written, so it
is unspent. The key must be the one the vault account registered with the pool. Notes must come
in strictly increasing note id order, so none counts twice. NAV is the sum over tokens of
`(vault balance + account balance + notes) × price / scale`. The message also carries a salted
commitment to the per-token totals and a hash of the key, which the vault pins so the prover
cannot use a different key.

It proves soundness, not completeness: a prover could leave notes out and understate NAV,
but cannot overstate it. See the threat model.

## Deposits

- Priced at the latest checkpoint: `shares = assets × (supply + 1000) / (nav + 1)`. Before the
  first proof the vault holds only deposits, so the opening price applies.
- After the first proof, deposits need a fresh NAV (no older than `max_nav_age`).
- Caps: a vault cap on checkpoint NAV plus deposits since, and a per-depositor cap on net
  deposits. Zero means no cap.
- Entry fee goes to the treasury in the base asset.

## Leader stake

`deposit_leader_stake` mints shares to the leader and locks them. Locked shares cannot be
transferred or requested for withdrawal while the vault runs; the lock lifts only in escape
mode. Trading is allowed only while `locked × 10000 ≥ supply × min_leader_stake_bps`.

## Trading

The leader proposes a trade to the server. The server checks its guards and, if they pass,
co-signs the vault-account transaction. The transaction calls the pool, which calls the
anonymizer's `privacy_invoke`: the anonymizer swaps through the configured venue, checks the
output against `max(caller minimum, oracle fair value × (1 − max slippage))`, checks the size
cap, and returns the output as a new open note for the vault account.

The vault account refuses any call listed as a trade when `is_trading_allowed()` is false:
NAV stale, loss stop hit, leader stake short, paused or in escape mode.

## Withdrawals

1. `request_withdrawal(shares, receiver)` escrows the shares in the vault.
2. After a checkpoint whose snapshot is no earlier than the request, the guardian calls
   `fulfill_withdrawal(id, payouts)`. The vault works out `owed` from the checkpoint and the
   net shares after the exit fee, values the payouts at oracle prices, and requires
   `owed ≤ paid ≤ owed × (1 + payout_tolerance)`. It burns the shares, sends the exit fee
   shares to the treasury and pays from its public balances.
3. The owner can `cancel_withdrawal` any time while pending.

## Escape hatch

If a request is still pending `escape_delay` after it was made, anyone can call
`trigger_escape`. Escape mode is permanent:

- deposits, snapshots, trading and normal fulfilment stop;
- the vault account accepts a single guardian or escape-key signature, but only for pool
  calls and for transfers of tracked tokens back to the vault;
- once the guardian confirms everything is unshielded, or `escape_unshield_window` passes,
  holders `redeem_in_kind` for their pro-rata share of every public balance, with no fees.

## Loss stop and track record

Each checkpoint records the share price. The track record keeps the first and latest price,
the high-water mark, the current drawdown and the worst drawdown. When the drawdown reaches
`loss_stop_bps`, trading halts. Only a timelocked `ClearLossStop` resumes it, and resets the
high-water mark to the current price.

## Timelock

Every configuration change is a `ConfigChange` value. `propose_change` queues its Poseidon
hash with `eta = now + delay`; `execute_change` applies it after `eta`; `cancel_change`
drops it. The delay itself changes the same way and stays within 1 to 30 days. The vault
account address is set once without a delay, before any funds move.

## Launch caps

Guard values and their bounds:

| Guard | Bound | Suggested launch value |
| --- | --- | --- |
| `max_nav_age` | ≤ 7 days | 1 day |
| `min_epoch_interval` | ≤ `max_nav_age` | 1 hour |
| `loss_stop_bps` | ≤ 50% | 20% |
| `min_leader_stake_bps` | ≤ 100% | 5% |
| `payout_tolerance_bps` | ≤ 1% | 0.5% |
| `vault_deposit_cap` | any | 50,000 USDC |
| `depositor_cap` | any | 5,000 USDC |
| `escape_delay` | ≤ 14 days | 3 days |
| `escape_unshield_window` | ≤ 7 days | 2 days |

Server-side guards (need private holdings): per-trade size 10% of NAV, daily turnover 50%,
position 60%, slippage 1%, five-minute cooldown.
