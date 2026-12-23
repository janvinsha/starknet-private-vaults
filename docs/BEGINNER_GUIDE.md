# Veilfund: Beginner Guide

This project is a testnet prototype for private investment vaults on Starknet. This guide explains
it from the smallest useful pieces upward.

## The one-sentence explanation

A vault is an ERC20-like share contract: a leader manages it, depositors buy shares, and the value
of each share is calculated from a proven NAV (Net Asset Value).

## The pieces

| Piece | Plain-language job |
| --- | --- |
| `PrivateVault` | Mints/burns shares, holds fees and withdrawal requests, and stores NAV checkpoints |
| `VaultFactory` | Deploys vaults and keeps the list of vaults |
| `NavReporter` | Calculates NAV from public balances and private pool notes |
| `TradeGuard` | Checks trades against the vault's oracle and slippage rules |
| Guardian server | Co-signs pool actions and posts demo NAVs |
| Next.js website | Creates vaults and lets users lock stake, deposit and withdraw |
| STRK20 pool | Starknet's privacy pool for vault holdings |

## NAV

NAV means “net asset value”:

```text
NAV = public token balances + private pool note balances
      converted into the vault's base asset
```

One share is worth:

```text
NAV / outstanding share supply
```

The app should only use NAV after it has an accepted checkpoint. A vault may accept deposits before
its first NAV, but it is not fully operational until it has a checkpoint.

## Creating a vault

When a person uses `/create`:

1. The wallet becomes the vault's **leader**.
2. The browser makes a random pool private key.
3. The browser stores only the key's hash in the vault.
4. The browser downloads the private key to a JSON file.
5. The factory deploys a `PrivateVault`.
6. The vault terms become fixed.

The pool private key is important: it opens the vault's private notes. Keep the downloaded file.
Do not send it in normal chat or commit it to Git.

## Demo mode on Sepolia

The shortest working demo uses the **demo factory**:

- It uses the Sepolia demo privacy pool.
- It uses `DemoNavVerifier`.
- It posts NAV through the hosted guardian instead of SNIP-36.

The demo factory address is in [deployments/sepolia.json](../deployments/sepolia.json).

Set these environment variables:

```text
NEXT_PUBLIC_STARKNET_NETWORK=sepolia
NEXT_PUBLIC_STARKNET_RPC_URL=<Sepolia RPC URL>
NEXT_PUBLIC_VAULT_FACTORY_ADDRESS=<demoFactory address>
NEXT_PUBLIC_GUARDIAN_URL=<guardian public URL>
NEXT_PUBLIC_TEST_FAUCET=true
```

Set the guardian:

```text
FACTORY_ADDRESS=<demoFactory address>
GUARDIAN_ADDRESS=<guardian account address>
GUARDIAN_PRIVATE_KEY=<guardian private key>
STARKNET_RPC_URL=<Sepolia RPC URL>
```

## Starting a newly created vault

On the `/leader` page:

1. Lock some leader stake.
2. Upload the vault pool-key JSON.
3. Click **Register pool key**.
4. Sign the pool-registration request in the wallet.
5. Click **Post NAV**.

`Register pool key` performs the pool viewing-key/channel setup. `Post NAV`:

1. Gets the next epoch from the guardian.
2. Asks the leader wallet to sign it.
3. Sends the pool key and note list to the guardian.
4. Has the guardian snapshot and calculate NAV.
5. Submits the demo checkpoint.

The key is used by the browser and guardian for this demo calculation. The real SNIP-36 design keeps
private inputs inside the proof.

## Deposits

`deposit(assets, receiver, min_shares)`:

1. Takes the base asset.
2. Charges the entry fee.
3. Calculates shares at the latest proven NAV.
4. Mints vault shares to the receiver.

Before the first checkpoint, the vault uses net deposits as its opening basis.

## Withdrawals

The normal withdrawal flow is a queue:

1. The holder sends shares to the vault.
2. The guardian calculates an owed value at a proven checkpoint.
3. The guardian pays public balances.
4. The exit fee is paid in shares.

If a withdrawal remains unpaid past the configured escape delay, anyone can trigger escape mode.
The holder can then redeem a proportional share of each public token in kind.

The app is not yet complete for live private withdrawal payouts. The escape-hatch flow is the
fallback demonstrated by the contracts.

## Trading

Trading is restricted by:

- Fresh NAV
- Leader stake
- Loss stop
- Maximum trade size
- Maximum slippage
- Allowed tokens and routers

The leader proposes a trade, the guardian co-signs it only if the guards pass, and the contracts
check it again. Private trades use shadow accounts and STRK20 notes.

## Real NAV proofs

The demo verifier is not a trustless proof. SNIP-36 is the real path:

1. Take a snapshot.
2. Run `NavReporter.report_nav` in the virtual Starknet OS.
3. Generate proof facts for the snapshot block.
4. Attach the proof to `submit_nav`.
5. Set the factory NAV verifier to `0`.

No new vault contract is required. The existing `submit_nav` already checks proof facts.

The remaining implementation work is the proving/proof-attachment pipeline and private note discovery.

## What works today

- Vault creation
- Vault/ERC20 share reads
- Leader stake
- Public deposits
- Demo NAV posting
- Withdrawals and escape hatch in the contracts
- Public statements and proven track record

## What is still incomplete

- Real SNIP-36 prover integration
- Automatic recurring NAV worker
- Private note discovery
- Private shielding in the website
- Fully working private trades
- Guardian payout automation
- Mainnet support
