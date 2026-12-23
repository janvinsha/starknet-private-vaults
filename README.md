# Veilfund

Veilfund is private copy-trading and index vaults on Starknet. Anyone can open a vault and lead
it. Depositors buy shares, the leader trades, and everyone shares the result. What the vault holds
and what it trades stay inside Starknet's STRK20 privacy pool, yet depositors still get a track
record they can check: every share price comes from a NAV backed by a STARK proof, and return and
drawdown are built only from proven checkpoints.

There are no public vaults. Every vault is private.

> Status: built against the live STRK20 pool and shadow-account anonymizer on Starknet Sepolia.
> The contracts are unaudited and not ready for real funds. See
> [What is real and what is not yet](#what-is-real-and-what-is-not-yet).

## How it works

1. **Create.** A leader calls `VaultFactory.create_vault` from any wallet and becomes the vault's
   leader. They pick the base asset, the tokens the vault may hold, a guardian, the fees and the
   risk limits. Nothing about a vault can change after it is created, and the factory has no
   owner or admin functions. The vault's STRK20 pool key is made in the leader's browser; the
   vault stores only its hash.
2. **Deposit.** A depositor pays the base asset and gets shares at the last proven NAV, either
   from their wallet or privately from their STRK20 shadow account.
3. **Hold privately.** The vault itself is the pool user. Its holdings are notes that only its
   pool key can open. The pool asks the vault to approve every pool transaction that names it,
   and the vault approves only a fixed set of actions, signed by the leader and the guardian.
4. **Trade.** Each trade withdraws the sold token to a fresh, never-used shadow account of
   StarkWare's anonymizer, swaps through an allowed DEX router between the shared `TradeGuard`'s
   `begin` and `end`, and collects the bought token back into a new note for the vault, all in
   one pool transaction. On chain it looks like any other shadow account's trade.
5. **Snapshot.** Anyone calls `snapshot()`, which fixes the share supply, Pragma prices and public
   balances for the epoch at the current block.
6. **Prove NAV.** The guardian runs `NavReporter.report_nav` in Starknet's virtual OS against the
   snapshot block, with the pool key and note openings as private inputs, and proves the run.
   `submit_nav` checks the proof facts and stores a checkpoint, which updates the track record:
   return, high-water mark, current and worst drawdown.
7. **Withdraw.** A holder queues a withdrawal. It is priced at the next proven checkpoint and
   paid by the guardian from public balances. If the guardian stalls past the vault's escape
   delay, anyone can trigger the escape hatch and holders redeem their share of every token in
   kind.
8. **Disclose.** The vault registers a STRK20 viewing key with the pool, so the pool's auditor can
   read its notes. Each proven NAV also commits to the holdings per token, salted; the leader can
   give an auditor the amounts and salt for any epoch to check against the chain. Any depositor's
   statement can be rebuilt from public events.

## The four contracts

| Contract       | File                      | Job                                                                                                     |
| -------------- | ------------------------- | ------------------------------------------------------------------------------------------------------- |
| `PrivateVault` | `src/private_vault.cairo` | Shares, deposits, withdrawal queue, NAV checkpoints, track record, guards, escape hatch, pool signing   |
| `VaultFactory` | `src/factory.cairo`       | Anyone creates a vault and leads it; holds what every vault shares; lists vaults for the explorer       |
| `NavReporter`  | `src/nav_reporter.cairo`  | Run in the virtual OS: proves which notes the vault owns and that they are unspent, and outputs the NAV |
| `TradeGuard`   | `src/trade_guard.cairo`   | Shared by every vault: checks each trade's output against live Pragma prices as it happens              |

`src/strk20/` copies the pool's action types, hashes and proof-fact format from
[starkware-libs/starknet-privacy](https://github.com/starkware-libs/starknet-privacy) and pins them
with test vectors. `src/mocks/` holds test stand-ins only.

## What the chain enforces

- **Signing policy.** Leader and guardian together can register the viewing key, shield, move
  notes between the vault's own notes, unshield to the vault, and make one guarded trade. Either
  one alone can only move the vault's own notes and unshield to the vault, so withdrawals and the
  escape hatch never need both. External invokes are refused, and every note must be the vault's.
- **Fair trades.** The vault refuses to sign a trade over its size limit or with a minimum output
  more than its slippage limit below Pragma's price; the trade guard checks again at execution.
- **Leader stake.** The leader's stake is locked shares, and trading stops while it is below the
  vault's minimum share of the supply.
- **Loss stop.** Trading halts for good once the proven share price falls the set amount below
  its high-water mark.
- **Fresh NAV.** Deposits after the first proof, and all trading, need a recent proven checkpoint.
- **Exact payouts.** A withdrawal payout must be worth what is owed, plus at most the payout
  tolerance.
- **Caps and bounds.** Optional vault and per-depositor caps. Each fee is at most 5%, the loss stop
  at most 50%, the escape delay at most 14 days.

Full detail: [docs/SPEC.md](docs/SPEC.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Repository layout

```
src/              The four contracts, shared types, Pragma pricing, STRK20 formats, test mocks
tests/            snforge tests
server/           Guardian service: checks and co-signs trades, plans withdrawals, builds NAV
                  inputs, holdings disclosures and depositor statements
web/              Next.js app: explorer, vault pages, create, lead, statements
scripts/deploy/   Sepolia deploy script
docs/             Spec, threat model, architecture
```

## Build and test

Contracts need [Scarb](https://docs.swmansion.com/scarb/) 2.22.0 and
[Starknet Foundry](https://foundry-rs.github.io/starknet-foundry/) 0.65.0 (see `.tool-versions`).

```sh
scarb build
snforge test          # 119 tests
scarb fmt --check
scarb lint --test
```

The guardian service and the app need Node 20.9 or later.

```sh
cd server && npm ci && npm test        # 49 tests
cd web && npm ci && npm test           # 56 tests
```

The pool key hash, note and nullifier hashes and holdings commitment are pinned to the same test
vectors in Cairo, the guardian service and the app, so the three cannot drift apart.

## Deploy to Sepolia

```sh
scarb build
cd scripts/deploy && npm install && mkdir -p classes && npm run classes
node deploy.mjs <sncast account name>
```

The script publishes the four contracts, wires them to Starknet's STRK20 pool and anonymizer,
deploys test tokens, test prices and a test DEX, and opens one demo vault from your account. It is
resumable and prints the app's settings at the end. See
[scripts/deploy/README.md](scripts/deploy/README.md).

## Live on Sepolia

Deployed on 17 December 2026 with `vault-deploy-v6`. All addresses and transactions are in
[deployments/sepolia.json](deployments/sepolia.json).

| Contract                  | Address                                                              |
| ------------------------- | -------------------------------------------------------------------- |
| VaultFactory              | `0x5af389f79a531044de172a68b7908f40cd08632e3dd5524282c36aea99a0050`  |
| TradeGuard                | `0x6a1df118754d005c7f5e705fcb9d4f0527be4c5e999c8f6b8ab3fd203973364`  |
| NavReporter               | `0x616ac25b77a131c479e8c24d5686b47c79651e47fb65b1faa8d5d34065028eb`  |
| Demo vault (ETH and STRK) | `0x396cf4bdeea0a0b648674f8de0756758ec78b68d0765d251160d9fc08278eed`  |
| STRK20 pool (StarkWare)   | `0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91` |
| Shadow-account anonymizer | `0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147` |

The demo vault has its leader stake (100 tUSDC) and one deposit (1,000 tUSDC), and its first
NAV snapshot is taken. The deposits sit in the vault's own balance until the leader and the
guardian shield them into pool notes. Its proven NAV reads 0 until the first NAV proof lands.

## Run the app

```sh
cd web
cp .env.example .env.local   # set the RPC URL and NEXT_PUBLIC_VAULT_FACTORY_ADDRESS
npm ci
npm run dev
```

| Page             | What it does                                                                    |
| ---------------- | ------------------------------------------------------------------------------- |
| `/vaults`        | Explorer: every vault, sorted by proven return, drawdown, size, stake or fees   |
| `/vaults/[addr]` | Proven stats and NAV history, terms, deposit, withdraw, your statement          |
| `/create`        | Open a vault: tokens, guardian, a pool key made in the browser, fees and limits |
| `/leader`        | Your vaults: lock stake, watch the withdrawal queue                             |
| `/statements`    | Rebuild any depositor's statement from the proven record                        |

The app shows only what works end to end today. Shielding deposits into the pool, trades, NAV
proving, guardian payouts and private deposits are in the contracts and the
guardian service, and come into the app once they work on Sepolia. Until then a withdrawal that
isn't paid can always leave through the escape hatch.

## Run the guardian service

The service holds the guardian key, so run it only on a machine you control. It reads its
settings from the environment (`server/src/config.ts`); the deploy script writes a ready
`guardian.env` for its demo vault.

```sh
cd server && npm ci && npm run build && npm start
```

## Proving NAV

A NAV proof is a client-side proof of a `NavReporter.report_nav` call against the snapshot block,
the same kind of proof the pool accepts for its own actions. Starknet's SNIP-36 proving can be
self-hosted: the guardian runs the virtual-OS prover on its own machine (it needs about 18 GB of
memory) and sends `submit_nav` with the proof attached. This path is not tested yet; the contract
side is tested with proof facts set by the test framework.

**Automatic NAVs (demo factory).** The leader signs a one-time consent (`node deploy.mjs
<account> autonav`, 30 days by default) that hands the guardian the vault's pool key. The guardian
then checks every 10 minutes and posts a NAV through the demo verifier once the last one is past
half the vault's NAV age limit, so deposits never wait on a stale NAV. It finds the vault's unspent
notes in the test pool itself and keeps the test prices fresh. With the real prover the same
schedule sends a STARK-proven NAV instead (milestone 1).

**What a NAV counts (demo factory).** Every NAV the guardian posts, by the app's Post NAV button or
automatically, counts the vault's public balances and every unspent note it holds in the test
pool, which the guardian finds itself at the snapshot's block, so no caller can leave a note out.
The salt behind each NAV's holdings commitment comes from the vault's pool key and the epoch, so
it can always be rebuilt. The guardian saves each NAV's holdings disclosure; the leader downloads
it on the Lead page, and an auditor checks it against the proven NAV under Proven performance on
the vault's page.

## What is real and what is not yet

**Real:** the four contracts; the live STRK20 pool and shadow-account anonymizer on Sepolia; the
pool's action, note, nullifier and channel formats and its proof facts, checked against the
published code at commit `11664fb`; the guardian service's checks, planning and signing; the app.

**Test stand-ins on Sepolia:** the tokens, Pragma prices and the DEX router.

**Not working yet:**

- NAV proofs: the self-hosted prover path is untested.
- Shielding the vault's deposits into the pool needs Starknet's screening for the vault.
- Note discovery: the guardian service cannot read the vault's notes until it has indexer access,
  so it signs no trades yet.
- Withdrawal payouts: nothing pays a request at the next NAV yet, so the escape hatch is the way out.
- Private deposits are not in the app yet.
- Deposits through the Privacy Bridge from other chains are not wired.
- Starknet's Enclave is not public, so confidential composition uses the pool and shadow accounts.

## Roadmap

1. Proven NAV on Sepolia with the self-hosted prover, and screening for vault deposits.
2. Note discovery, a real DEX router (AVNU or Ekubo) and live Pragma prices.
3. A public testnet beta with outside leaders and depositors.

Audit and a capped mainnet launch come after.
