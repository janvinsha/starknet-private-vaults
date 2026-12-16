# Starknet Private Vaults

Copy-trading vaults on Starknet, written in Cairo. Depositors pool a base asset, a designated
leader trades the pool across a small allow-list of tokens, and every share holder owns a
pro-rata slice of the result.

This repository holds the vault core. Private leader trading through STRK20 comes next (see
[Roadmap](#roadmap)).

> Status: testnet prototype. The contracts are unaudited and not ready for real funds.

## How it works

- **Deposit.** Users deposit the base asset (for example USDC) and receive vault shares priced
  at the vault's net asset value. A minimum-shares argument protects against price movement.
- **Trade.** Only the leader can trade, only between allow-listed tokens, and only through the
  configured swap venue. Every trade must fill at no worse than the oracle price minus the
  vault's maximum slippage, so a careless or compromised leader cannot sell vault funds cheaply.
- **Redeem.** Holders burn shares and receive their slice of every token the vault holds, in
  kind. Redemption never depends on an oracle or a swap, and it stays open while the vault is
  paused.
- **Fees.** An entry fee on deposits, an exit fee on redemptions and a yearly management fee,
  all sent to the treasury and capped in the contract (5% each).

## Security properties

- Leader trades are bounded by the token allow-list, an oracle price floor and the leader's own
  minimum output. The swap venue's allowance is reset to zero after every trade.
- Withdrawals are always available and paid in kind, so holders can exit even if the leader,
  the oracle or the swap venue misbehaves.
- Shares use a decimals offset with virtual shares, which makes first-depositor donation
  attacks unprofitable.
- Management fees accrue before every deposit, redemption and fee change, so a new rate never
  applies to time already elapsed.
- Built on OpenZeppelin Cairo components: ERC-20 shares, two-step ownership, pausing and a
  reentrancy guard.

## Project layout

```
src/
  vault.cairo          CopyTradingVault contract
  interfaces/          Vault, swap adapter and price oracle interfaces
  math.cairo           Fixed-point helpers (fees, share pricing)
  constants.cairo      Fee caps, limits and offsets
  errors.cairo         Revert reasons
  types.cairo          FeeConfig and TokenAmount
  mocks/               Test token, price oracle and swap venue
tests/                 snforge test suite
scripts/               Sepolia deployment script
web/                   Next.js frontend (see web/README.md)
```

The vault talks to the outside world through two small interfaces:

- `ISwapAdapter` routes a trade to a venue such as AVNU or Ekubo.
- `IPriceOracle` prices holdings, for example from Pragma.

## Build and test

Requires [Scarb](https://docs.swmansion.com/scarb/) 2.22.0 and
[Starknet Foundry](https://foundry-rs.github.io/starknet-foundry/) 0.65.0 (see `.tool-versions`).

```sh
scarb build
snforge test
scarb fmt --check
scarb lint --test
```

## Deploy to Sepolia

`scripts/deploy_sepolia.sh` deploys a demo setup: mock USDC, WETH and STRK, a mock oracle, a mock
swap venue with liquidity, and a USDC vault that tracks all three tokens. It needs an
[sncast account](https://foundry-rs.github.io/starknet-foundry/starknet/account.html) with
Sepolia STRK for fees.

```sh
ACCOUNT=<sncast account> RPC_URL=<sepolia rpc url> OWNER=<address of that account> \
  scripts/deploy_sepolia.sh
```

Addresses are written to `deployments/sepolia.json`.

## Frontend

`web/` is a Next.js app for depositors and the leader: connect a Starknet wallet, see the vault's
value, share price and holdings, deposit, withdraw, and rebalance. Point it at a deployed vault:

```sh
cd web
cp .env.example .env.local   # set NEXT_PUBLIC_STARKNET_RPC_URL and NEXT_PUBLIC_VAULT_ADDRESS
npm install
npm run dev
```

## Private vault (STRK20)

`PrivateCopyVault` is the private version. The vault's holdings sit as STRK20 privacy-pool notes
owned by a vault account that the leader and a guardian server co-sign. Trades go through our
own `privacy_invoke` anonymizer with an oracle price floor, a token allow-list and a size cap.
Share price comes from a NAV reporter run in the virtual Starknet OS against the pool's state,
proven the same way STRK20 proves its own client actions, so the track record (returns, high-water mark, drawdown) is provable without
revealing positions. Guards: locked leader stake, loss stop, NAV freshness, escape hatch,
timelocked config and deposit caps.

- Spec: [docs/SPEC.md](docs/SPEC.md)
- Threat model: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md)
- What is real and what is a stand-in: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Strategy server: [server/](server/)

It targets the live STRK20 pool (Sepolia `0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91`).
Still to arrange with Starknet: prover access for the NAV reporter, screening for the
anonymizer, and indexer access for note discovery. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
The Sepolia deployment on the real pool is in [deployments/sepolia-private.json](deployments/sepolia-private.json).

## Roadmap

1. **Venue and oracle adapters.** AVNU or Ekubo swap adapter and a Pragma oracle adapter with
   staleness checks, replacing the mocks on testnet.
2. **Private leader trading.** The leader trades through STRK20, Starknet's private token
   standard, using a `privacy_invoke` anonymizer, so followers cannot front-run or copy the
   strategy for free.
3. **Viewing keys.** Depositors and auditors get read access to positions and performance
   without making them public.
4. **Mainnet beta.** Audit, deposit caps and a first public vault.
