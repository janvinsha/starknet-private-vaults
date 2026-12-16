# Private Vaults web app

Next.js frontend for the `CopyTradingVault` contract. Depositors connect a Starknet wallet, see the
vault's value, share price and holdings, and deposit or withdraw. The leader rebalances the vault
from the Leader page.

## Stack

- [Next.js](https://nextjs.org/) 16 (App Router) and React 19
- [starknet.js](https://starknetjs.com/) 11 for RPC reads and wallet accounts (`WalletAccountV6`)
- [get-starknet](https://github.com/starknet-io/get-starknet) 6 for wallet discovery (Ready, Braavos
  and other wallet-standard extensions)
- [TanStack Query](https://tanstack.com/query) for cached, auto-refreshing reads
- Tailwind CSS 4, ESLint, Prettier and Vitest

## Run it

```sh
cp .env.example .env.local   # then fill in the RPC URL and vault address
npm install
npm run dev
```

| Variable                            | Purpose                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `NEXT_PUBLIC_STARKNET_RPC_URL`      | Starknet RPC endpoint (spec 0.9 or later) for the vault's network        |
| `NEXT_PUBLIC_STARKNET_NETWORK`      | `sepolia` or `mainnet`; the app asks the wallet to match it              |
| `NEXT_PUBLIC_VAULT_ADDRESS`         | Vault address from `deployments/sepolia.json`                            |
| `NEXT_PUBLIC_PRIVATE_VAULT_ADDRESS` | Private vault; defaults to `deployments/sepolia-private.json` on Sepolia |
| `NEXT_PUBLIC_TEST_FAUCET`           | `true` shows a button that mints mock USDC on Sepolia for demos          |

## Layout

```
src/
  app/                  Invest (/) and Leader (/leader) pages
  components/
    wallet/             Wallet discovery, connection and account state
    vault/              Stats, holdings, deposit, withdraw, trade and faucet
  hooks/                Vault queries, transaction lifecycle, debouncing
  lib/
    abi/                Contract ABIs generated from the Cairo build
    vault-client.ts     Typed reads and call builders for the vault
    vault-math.ts       Share price, NAV share and slippage helpers
    format.ts           Token amount parsing and formatting
    config.ts           Environment validation
scripts/sync-abis.mjs   Regenerates src/lib/abi after contract changes
```

## How a deposit works

1. The app reads `preview_deposit` for the typed amount and sets the minimum shares 0.5% below it.
2. It sends one multicall: `approve` on the asset (only when the allowance is short), then
   `deposit(assets, receiver, min_shares)`.
3. It waits for the transaction, then refreshes the vault and the wallet's position.

Withdrawals call `redeem`, which pays a pro-rata slice of every holding. Leader trades call
`execute_swap` with a minimum output from the oracle quote less the chosen tolerance; the vault
also enforces its own oracle floor.

## Checks

```sh
npm run lint
npm run typecheck
npm test
npm run format:check
npm run build
```

After changing the contracts, run `scarb build` at the repository root and then `npm run sync-abis`.
