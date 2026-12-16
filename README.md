# Veilfund

Veilfund is a private copy-trading vault on Starknet. A leader trades a pool of depositors' money and
everyone shares the result, but the vault's holdings and trades stay private inside Starknet's
STRK20 privacy pool. Depositors still get a track record they can check, because every
share-price update must come with a proof of the vault's value (NAV) that the chain verifies.

Any wallet can open a vault and lead it. A `VaultFactory` deploys a vault with the leader's own
fees and trading limit, which are fixed from then on. Followers compare vaults in the app's
explorer by leader, fees, the leader's own stake and proven track record, then join one.

> Status: running on Starknet Sepolia against the live STRK20 privacy pool. The contracts are
> unaudited and not ready for real funds.

## How it works

1. **Deposit.** A depositor puts in the base asset (USDC) and gets vault shares priced at the
   last proven NAV. From the frontend this can be done privately, from the depositor's STRK20
   shadow account.
2. **Hold privately.** The vault's money sits as notes in the STRK20 pool, owned by a vault
   account that needs both the leader's and a guardian server's signatures.
3. **Trade.** The leader proposes a trade, the guardian checks its limits and co-signs, and the
   pool calls our anonymizer through `privacy_invoke`. The anonymizer swaps with an oracle price
   floor, a token allow-list and a size cap, and returns the output as a new private note.
4. **Snapshot.** Anyone calls `snapshot()`, which freezes share supply, prices and public
   balances for the epoch at the current block.
5. **Prove NAV.** The guardian runs `NavReporter.report_nav` in Starknet's virtual OS against
   that block. The run reads the pool's notes and nullifiers, checks that each counted note
   belongs to the vault account and is unspent, and outputs the NAV. `submit_nav` then checks the
   proof facts on the transaction (right block, message from the vault's reporter) before it
   stores a checkpoint and updates the track record (returns, high-water mark, drawdown).
6. **Withdraw.** A holder requests a withdrawal, which is priced at the next proven checkpoint
   and paid by the guardian. If the guardian stalls, the holder can trigger the escape hatch and
   holders redeem their share of every token in kind.

### Safety limits

- Oracle price floor and size cap on every trade, enforced on chain by the anonymizer.
- Locked leader stake, and a loss stop that halts trading at a set drawdown.
- NAV freshness: deposits and trades need a recent proven checkpoint.
- Withdrawal payouts must match what is owed.
- Deposit caps while the vault is young.
- Config changes wait out a timelock, and each fee is capped at 5% in the contract.

Full detail: [docs/SPEC.md](docs/SPEC.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Repository layout

```
src/
  private_vault.cairo   PrivateCopyVault: shares, deposits, withdrawal queue, NAV checkpoints, guards
  vault_account.cairo   VaultAccount: 2-of-2 account that owns the vault's pool notes
  anonymizer.cairo      PrivateSwapAnonymizer: the privacy_invoke swap helper
  nav_reporter.cairo    NavReporter: computes NAV from the pool's storage inside the virtual OS
  strk20/               STRK20 pool views, note and nullifier hashes, proof facts
  oracles/              Pragma price adapter
  vault.cairo           CopyTradingVault: the public vault each leader opens from the factory
  vault_factory.cairo   VaultFactory: any wallet creates a vault and becomes its leader
  mocks/                Test token, price oracle, swap venue and privacy pool
tests/                  snforge tests
server/                 Strategy server (guardian): trade checks, withdrawals, NAV inputs
web/                    Next.js frontend
deployments/            Sepolia addresses
docs/                   Spec, threat model, architecture
```

## Build and test

Contracts need [Scarb](https://docs.swmansion.com/scarb/) 2.22.0 and
[Starknet Foundry](https://foundry-rs.github.io/starknet-foundry/) 0.65.0 (see `.tool-versions`).

```sh
scarb build
snforge test          # 106 tests
scarb fmt --check
scarb lint --test
```

The strategy server and frontend need Node 20.9 or later.

```sh
cd server && npm ci && npm test        # 30 tests
cd web && npm ci && npm test           # 41 tests
```

The note, nullifier and NAV hashes are checked against shared fixed vectors in both Cairo and
TypeScript, so the contracts and the server cannot drift apart.

## Run the frontend

```sh
cd web
cp .env.example .env.local   # set NEXT_PUBLIC_STARKNET_RPC_URL to a Sepolia RPC endpoint
npm ci
npm run dev
```

The private vault page (`/private`) opens the Sepolia vault below by default. Set
`NEXT_PUBLIC_PRIVATE_VAULT_ADDRESS` to use another one. Private deposits need a wallet that
supports the STRK20 wallet API.

## Run the strategy server

The server holds the guardian key and the vault account's viewing key, so run it only on a
machine you control. It reads `STARKNET_RPC_URL`, `VAULT_ADDRESS`, `VAULT_ACCOUNT_ADDRESS`,
`ANONYMIZER_ADDRESS`, `GUARDIAN_PRIVATE_KEY` and `VAULT_VIEWING_KEY` from the environment. The
optional trade limits are listed in `server/src/config.ts`.

```sh
cd server && npm ci && npm run build && npm start
```

## Sepolia deployments

### Private vault on the real STRK20 pool (16 Dec 2026)

The vault wired to Starknet's live STRK20 privacy pool. Deploy, leader stake and deposit, and
the first NAV snapshot all succeeded. The first proven checkpoint waits on prover access (see
below). Also in [deployments/sepolia-private.json](deployments/sepolia-private.json).

| Contract                         | Address                                                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| STRK20 privacy pool (Starknet's) | [`0x0254a6b2…0d91`](https://sepolia.voyager.online/contract/0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91) |
| PrivateCopyVault                 | [`0x0641f207…fb9d`](https://sepolia.voyager.online/contract/0x0641f2074cc843c5c39cec4db304dc99a8999cad9ea6ea7d3767685f6d3cfb9d) |
| NavReporter                      | [`0x0605fddc…379b`](https://sepolia.voyager.online/contract/0x0605fddc9f0da68e1f8ba7286c2620209e62bd6e69e83dcfac6daebe8aab379b) |
| VaultAccount                     | [`0x05725f63…df94`](https://sepolia.voyager.online/contract/0x05725f6310b5ff1b01b81937daa6eab24b062bf2f80fa2126114ff5afc92df94) |
| PrivateSwapAnonymizer            | [`0x001cc6fa…c6a5`](https://sepolia.voyager.online/contract/0x001cc6fa2b9291ff87cb95db5f50729b40f3ea07a4fec67a4a8010255106c6a5) |
| Test USDC (mock)                 | [`0x05e8273f…7228`](https://sepolia.voyager.online/contract/0x05e8273f6e1907bdc8cb9022f6a3473f9728051c31b516daf506fe3daf9b7228) |
| Price oracle (mock)              | [`0x0276b34a…99d2`](https://sepolia.voyager.online/contract/0x0276b34ace57fde03859e27c78beaf3c4292bf668a5497a91551ec860c6299d2) |
| Swap adapter (mock)              | [`0x034b4330…12b2`](https://sepolia.voyager.online/contract/0x034b4330081b838122206979f2a22e1b7470277618ba8737edf0e8d59b8212b2) |

| Transaction                 | Hash                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Declare NavReporter         | [`0x00bc5cff…5a20`](https://sepolia.voyager.online/tx/0x00bc5cfff4c287d903a435c3c415296922da869398832921c894b922a6fe5a20) |
| Declare PrivateCopyVault    | [`0x02727aa9…7396`](https://sepolia.voyager.online/tx/0x02727aa9ad525b2b13397d73b0dff7471bbdefd3806d18abbfd489f5c1d47396) |
| Deploy and wire to the pool | [`0x02bd3b41…de14`](https://sepolia.voyager.online/tx/0x02bd3b415a34260f9663ce71cfeeabe7b75fab71cf4eea3afc530c901b6ede14) |
| Leader stake and deposit    | [`0x0023ae77…8323`](https://sepolia.voyager.online/tx/0x0023ae77696f3fa3a6b3daa7880ea187bf409312fc4a198fd520f1da18208323) |
| First NAV snapshot          | [`0x0161ddef…1eee`](https://sepolia.voyager.online/tx/0x0161ddeff45535806ce66e2df43a42eae22900389381fa6ac259210d1b144eee) |

### Private vault with a mock pool (16 Dec 2026)

The same vault run end to end against a mock pool and a mock proof registry: deposit, proven
checkpoint, withdrawal request, second checkpoint and payout (500 test USDC paid out, 500
shares burned).

| Contract or transaction | Address or hash                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| PrivateCopyVault        | [`0x1c4f18cc…481e`](https://sepolia.voyager.online/contract/0x1c4f18cc37b69cafa6e982f548bd5741e82d541d7dc2974eaa850cfc732481e) |
| VaultAccount            | [`0x6cd06952…71ff`](https://sepolia.voyager.online/contract/0x6cd0695296cf25757ae49d2ceadddedb4233dc33e4156336fcf4a1ed8b71ff)  |
| Mock privacy pool       | [`0x7a4665b0…d1b`](https://sepolia.voyager.online/contract/0x7a4665b04361fee5f2320bfba7b59d9c2c00775e5ce8744bab71d6cbd748d1b)  |
| Deposit                 | [`0x71a53519…49f4`](https://sepolia.voyager.online/tx/0x71a5351941dc0d1ddbf56515a6059112db3ba49d608ef2bce31eaaac5e749f4)       |
| Withdrawal payout       | [`0x3ff854ce…82a9`](https://sepolia.voyager.online/tx/0x3ff854ce8b5ae46e23f93c9a3831f771f582a90041fae75d5150b1c67a282a9)       |

### Vault factory

`VaultFactory` lets any wallet open a public `CopyTradingVault` and lead it. The caller becomes
the vault's leader and fee recipient, and the factory stays its owner with no admin functions, so
the fees, slippage limit and token list can't change after creation. To deploy the factory with
test tokens and open a demo vault, run `node deploy.mjs <sncast account>` from the
`vault-deploy-v5` bundle. It prints the `NEXT_PUBLIC_VAULT_FACTORY_ADDRESS` for the frontend.

Private vaults are still deployed one at a time: each needs its own trading keys and pool
registration, and its share price needs prover access.

### Public prototype

The first, fully public `CopyTradingVault` with mock tokens, oracle and swap venue:
[`0x00a78262…7958`](https://sepolia.voyager.online/contract/0x00a782623486791446e9a1993a0199b5159c1a9ecfa9ed85cd1f47d98f407958).
All addresses are in [deployments/sepolia.json](deployments/sepolia.json). To deploy your own,
run `scripts/deploy_sepolia.sh` with an
[sncast account](https://foundry-rs.github.io/starknet-foundry/starknet/account.html) that holds
Sepolia STRK:

```sh
ACCOUNT=<sncast account> RPC_URL=<sepolia rpc url> OWNER=<address of that account> \
  scripts/deploy_sepolia.sh
```

## What is real and what is still mocked

**Real:** the vault, vault account, anonymizer, NAV reporter and Pragma adapter contracts; the
live STRK20 pool on Sepolia; STRK20 note, nullifier and channel hashes matching the published
pool; proof-fact checks in the format the pool uses; the strategy server's guards, planning and
signing; private deposits and withdrawals in the frontend through STRK20 shadow accounts.

**Mocked on Sepolia:** test USDC, the price oracle (the Pragma adapter is ready) and the swap
venue.

**Waiting on Starknet:**

- Prover access for `NavReporter` runs, so `submit_nav` can store proven checkpoints.
- Registering the vault account with the pool, which is itself a proven action.
- Screening settings for the anonymizer's deposits back into the pool.
- Indexer access, so the server can find the vault account's notes.

## Roadmap

1. Proven NAV checkpoints on Sepolia once prover access is in place.
2. Private vaults from the factory, with per-leader trading keys and guardian onboarding.
3. A real swap venue adapter (AVNU or Ekubo) and live Pragma prices.
4. Note discovery in the server, and stronger protection for the guardian key.
5. Viewing keys for depositors and auditors, without making positions public.
6. Audit, then a capped mainnet beta.
