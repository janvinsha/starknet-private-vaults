# Veilfund web app

Next.js frontend for Veilfund private vaults. Anyone can open a vault and lead it; followers compare
vaults by their proven NAV history and deposit. A vault's holdings and trades stay in Starknet's
STRK20 privacy pool, so the app shows only what is public and proven: the NAV checkpoints, the
return and drawdown built from them, the vault's fixed terms and the leader's locked stake.

## Pages

| Page             | What it does                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------- |
| `/`              | Overview of how the vaults work and what is live on this network                                      |
| `/vaults`        | Explorer: every vault the factory created, sorted and filtered by proven return, drawdown, size, fees |
| `/vaults/[addr]` | Proven stats, NAV chart and checkpoints, terms, deposit, withdraw, your statement, leader controls    |
| `/create`        | Open a vault: tokens, guardian, a pool key made in the browser, fees and risk limits                  |
| `/leader`        | The vaults you lead: lock stake, open NAV epochs, watch the withdrawal queue                          |
| `/verify`        | Check a leader's holdings disclosure against the chain, and rebuild any depositor's statement         |

Trades are not made from the browser. Each trade spends pool notes through a fresh shadow account,
needs the guardian's co-signature and a STARK proof, so it runs from the guardian service in
`../server` and its command line.

## Run it

```sh
cp .env.example .env.local   # then fill in the RPC URL and the factory address
npm install
npm run dev
```

| Variable                            | Purpose                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------- |
| `NEXT_PUBLIC_STARKNET_RPC_URL`      | Starknet RPC endpoint (spec 0.9 or later)                                  |
| `NEXT_PUBLIC_STARKNET_NETWORK`      | `sepolia` or `mainnet`; the app asks the wallet to match it                |
| `NEXT_PUBLIC_VAULT_FACTORY_ADDRESS` | The factory from the deploy bundle; empty shows a "not deployed yet" state |
| `NEXT_PUBLIC_TEST_FAUCET`           | `true` shows a button that mints the mock base asset on Sepolia            |

## Layout

```
src/
  app/            Pages listed above
  components/
    wallet/       Wallet discovery, connection and account state
    vault/        Stats, NAV history, terms, deposit, withdraw, statement, leader panel, faucet
  hooks/          Vault and factory queries, transaction lifecycle, debouncing
  lib/
    felt.ts       Felt, u256 and ByteArray encoding shared by the clients
    vault.ts      Typed reads and call builders for PrivateVault
    factory.ts    Typed reads, create-vault checks and serialization for VaultFactory
    metrics.ts    Return, drawdown, explorer sorting and depositor statements from checkpoints
    disclosure.ts Holdings-commitment check for viewing-key disclosures
    strk20.ts     Private deposits from a STRK20-capable wallet through a shadow account
    create-form.ts, chart.ts, format.ts, errors.ts, config.ts
```

`lib/factory.test.ts` and `lib/disclosure.test.ts` pin the same golden vectors as the Cairo tests
(`tests/test_strk20_vectors.cairo`) and the guardian service, so the browser's key hash and
holdings commitment are checked against the contracts.

## Checks

```sh
npm run lint
npm run typecheck
npm test
npm run format:check
npm run build
```
