# Private Vaults web app

Next.js frontend for the private copy-trading vault (`PrivateCopyVault`) on Starknet Sepolia.
Depositors connect a wallet, deposit test USDC, see their vault shares and what they are worth,
request a withdrawal and follow it until it is paid. The vault's guardian can make a NAV checkpoint
from the same page, which pays pending withdrawals.

The older public vault (`CopyTradingVault`) pages are still here at `/public` and `/leader` when
`NEXT_PUBLIC_VAULT_ADDRESS` is set.

## Stack

- [Next.js](https://nextjs.org/) 16 (App Router) and React 19
- [starknet.js](https://starknetjs.com/) 11 for RPC reads and wallet accounts (`WalletAccountV6`)
- [get-starknet](https://github.com/starknet-io/get-starknet) 6 for wallet discovery (Ready, Braavos
  and other wallet-standard extensions)
- [TanStack Query](https://tanstack.com/query) for cached, auto-refreshing reads
- Tailwind CSS 4, ESLint, Prettier and Vitest

## Run it

```sh
npm install
echo SNCAST_ACCOUNT=vault-deployer > .env.local   # optional, see below
npm run dev
```

Then open http://localhost:3000.

### Contract addresses

All addresses are in one file, `src/config/sepolia-private.json`: the vault, USDC, price oracle,
privacy pool, NAV fact registry, adapter, vault account and anonymizer, plus the RPC URL and whether
the deployment uses test contracts (`"mocks": true`). To point the app at another deployment, such
as the real STRK20 pool, edit that file. Nothing else needs to change.

### Wallets

The Connect button lists every Starknet wallet extension the browser has (Ready, Braavos). If no
wallet shows up, or it won't connect, set `SNCAST_ACCOUNT` in `.env.local` to an sncast account name
and choose **Use local test account**. The dev server then signs with that account. Its key stays on
the server, and it only signs the vault's own calls (approve the vault, mint test USDC, deposit,
withdraw, cancel and checkpoint) for requests from the app's own page. It is off in production
builds.

### Checkpoints and payouts

A withdrawal is paid when the guardian submits the next NAV checkpoint. When the connected account
is the guardian and the deployment uses test proofs, the page shows a **Checkpoint** panel:

1. **Take snapshot** records the vault's state (at most once a minute).
2. **Prove and pay** registers a test NAV proof for that snapshot, submits the NAV and pays every
   pending withdrawal requested before the snapshot, in one transaction.

Deposits stop when the last checkpoint is older than a day, so make one before a demo.

## Layout

```
src/
  app/                  Private vault (/), public vault (/public), Leader (/leader),
                        api/test-account (local signer)
  config/               sepolia-private.json: every contract address in one place
  components/
    wallet/             Wallet discovery, connection and account state
    private/            Private vault overview, deposit, withdraw and checkpoint panel
    vault/              Public vault stats, holdings, deposit, withdraw, trade and faucet
  hooks/                Vault queries, transaction lifecycle, debouncing
  lib/
    abi/                Contract ABIs generated from the Cairo build
    private-vault-client.ts  Typed reads and call builders for the private vault
    nav-operator.ts     NAV checkpoint and payout planning
    test-account-*.ts   Local test account client and the calls it may sign
    vault-client.ts     Typed reads and call builders for the public vault
    vault-math.ts       Share price, NAV share and slippage helpers
    format.ts           Token amount parsing and formatting
    config.ts           Environment validation
scripts/sync-abis.mjs   Regenerates src/lib/abi after contract changes
```

## How a deposit works (public vault)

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
