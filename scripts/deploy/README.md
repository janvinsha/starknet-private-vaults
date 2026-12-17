# Sepolia deploy

Deploys the four Veilfund contracts against Starknet's real STRK20 privacy pool
(`0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91`) and shadow-account
anonymizer (`0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147`), with test
tokens, test Pragma prices and a test DEX, then opens one demo vault.

```sh
scarb build
cd scripts/deploy && npm install
mkdir -p classes && npm run classes
node deploy.mjs <sncast account name | account address>
node deploy.mjs <account> prices   # refresh the test prices, which expire after 48 hours
```

The script is resumable: it keeps its place in `progress.json`. It writes `pool-key.json` (the
demo vault's pool key) and `guardian.env` (settings for the guardian service in `server/`).
Those files and `progress.json` hold private keys and are gitignored.

`DRY_RUN=1 node deploy.mjs <address>` prints the planned addresses without touching the chain.
