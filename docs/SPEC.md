# Specification

Veilfund has four contracts. There are no public vaults: every vault keeps its holdings as notes
in Starknet's STRK20 privacy pool, trades through fresh shadow accounts and publishes only proven
NAV and a track record.

## VaultFactory

- No owner and no admin functions. Its settings are fixed at deployment: the vault class, the
  STRK20 pool, the shadow-account anonymizer, the trade guard, the NAV reporter, the Pragma
  settings (oracle, maximum price age, minimum sources), the allowed DEX routers and the allowed
  tokens with their Pragma pairs.
- `create_vault(params)`: anyone can create a vault. The caller becomes its leader. The params are
  name, symbol, base asset, the other tokens it may hold (up to 8 in all, each on the allowed
  list), the guardian, the hash of the vault's pool key, fees and guards. Out-of-range terms
  revert.
- Views: `vault_count`, `vault_at`, `vaults(from, count)`, `is_vault`, `vaults_of(leader)`, the
  infrastructure, oracle, routers and allowed tokens.

## PrivateVault

### Roles

- **Leader**: whoever created the vault. Trades, earns the fees and must keep a locked first-loss
  stake.
- **Guardian**: an account named at creation. Co-signs every pool action with the leader, serves
  withdrawals and proves NAV.
- **Depositors**: anyone, from a wallet or from a STRK20 shadow account.

### Terms, fixed at creation

| Term                                                                        | Bound             |
| --------------------------------------------------------------------------- | ----------------- |
| Entry, exit, management                                                     | ≤ 500 bps each    |
| `max_nav_age`                                                               | ≤ 7 days          |
| `loss_stop_bps`                                                             | ≤ 5000            |
| `payout_tolerance_bps`                                                      | ≤ 100             |
| `escape_delay`                                                              | ≤ 14 days         |
| `escape_unshield_window`                                                    | ≤ 7 days          |
| `max_slippage_bps`                                                          | ≤ 1000            |
| `max_trade_bps`, `min_leader_stake_bps`, `min_epoch_interval`, deposit caps | checked for range |

### Shares

- ERC20 shares with a decimals offset of 3 and 1000 virtual shares, so donations can't skew the
  price.
- `deposit(assets, receiver, min_shares)` mints at the latest proven NAV. Before the first proof,
  deposits need no prices; after it, the NAV must be fresh. The entry fee goes to the leader in
  the base asset. Vault and per-depositor caps apply when set.
- `deposit_leader_stake` is the same for the leader, and the shares are locked. Locked shares can
  only move in escape mode.
- `request_withdrawal(shares, receiver)` takes the shares into the vault and queues the request.
  `cancel_withdrawal` returns them to the owner.
- The exit fee is paid in shares to the leader. The management fee is minted to the leader by
  `accrue_management_fee`.

### NAV and track record

- `snapshot()` opens an epoch (at most once per `min_epoch_interval`): it records the supply, a
  Pragma price for every tracked token and the vault's public balances, hashed into the snapshot.
- The guardian runs `NavReporter.report_nav` in the virtual Starknet OS against that block, proves
  the run, and sends `submit_nav(report)` with the proof attached. The vault accepts the report
  only if the proof's message from the reporter matches `expected_nav_output(report)`.
- Each accepted report becomes a checkpoint: epoch, time, NAV, supply, share price, holdings
  commitment and proof block. `track_record()` gives the first, latest and peak share price,
  current drawdown and maximum drawdown.
- If the drawdown from the peak passes `loss_stop_bps`, trading stops for good.

### Withdrawals and escape

- `fulfill_withdrawal(request_id, payouts)` is the guardian's. It needs a checkpoint taken after
  the request and a fresh NAV. The payouts' value at Pragma prices must cover what is owed and
  exceed it by at most `payout_tolerance_bps`. It is not allowed in escape mode.
- `trigger_escape(request_id)`: anyone can call it once a withdrawal has waited longer than
  `escape_delay`. The vault then stops trading and deposits.
- In escape mode either signer can unshield every note to the vault. Once the guardian calls
  `confirm_unshield_complete`, or `escape_unshield_window` has passed, `redeem_in_kind` burns
  shares for their slice of every public balance.

### Approving pool actions

The pool asks the vault through `is_custom_signature_valid(calls, additional_data, signature)`.
The signature holds SNIP-12 signatures from the leader and the guardian, or from one of them.

| Action                                                            | Who must sign     |
| ----------------------------------------------------------------- | ----------------- |
| Set viewing key, open channel or subchannel, create or open notes | Leader + guardian |
| Shield deposits into the pool (not in escape mode)                | Leader + guardian |
| Use notes, withdraw                                               | Leader + guardian |
| One trade through the anonymizer (below)                          | Leader + guardian |
| Moves of the vault's own notes, withdraw to the vault only        | Either one        |
| External invokes                                                  | Refused           |

A trade must be allowed: not halted, not in escape mode, NAV fresh, shares outstanding, and the
leader's locked stake at least `min_leader_stake_bps` of supply. It spends at most
`max_trade_bps` of NAV, its tokens and router must be on the vault's lists, and its minimum
output must be within `max_slippage_bps` of Pragma's price. The output returns into a new note
owned by the vault. `is_valid_signature` always returns 0, so no bare hash is ever approved.

## TradeGuard

Shared by every vault, and takes no vault address. Inside the shadow account's multicall,
`begin(token_in, token_out)` records the balances, and `end(min_out)` checks that the output met
`min_out` and is within the guard's slippage limit (at most 1000 bps) of Pragma's fair output.

## NavReporter

`report_nav(input)` runs only inside a client-side proof. It reads the pool's storage for every
note the vault's pool key opens, checks each is owned by the vault and unspent at the snapshot
block, values the notes and the public balances at the snapshot's prices, and sends the NAV and a
holdings commitment as its message. `compute_nav` returns the same message without sending it.

## Viewing keys and statements

The vault registers its viewing key with the pool, which escrows it for the pool's auditor. The
guardian service gives an auditor a disclosure of the holdings behind any checkpoint, and gives a
depositor a statement of their shares, deposits and value, checked against the chain.

## Not in this version

Enclave composition, Privacy Bridge deposits, note discovery from an indexer, and a tested
self-hosted prover run. See the README.
