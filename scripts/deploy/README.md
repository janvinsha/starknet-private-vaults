# Sepolia deploy (v7)

v7 sits next to the v6 deploy and reuses its test tokens, test prices, test DEX, trade guard
and guardian account. It adds:

- **Real-pool factory**: vaults on Starknet's STRK20 pool
  (`0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91`). Every NAV needs a
  STARK proof, so these vaults can't post a NAV until prover access exists.
- **Demo factory** (DEMO): vaults on our own test pool, test anonymizer and test shadow
  accounts, with a demo NAV verifier that accepts the NAV the guardian posts. This is what runs
  end to end today. It is labelled demo everywhere.

Both factories name the same guardian for every vault, the hosted service in `server/`.

```sh
bash ../cbuild.sh scarb build            # or: scarb build
cd scripts/deploy && npm install
mkdir -p classes && npm run classes
# bundle for sending: esbuild deploy.mjs --bundle --platform=node --format=esm --outfile=dist/deploy.mjs
node deploy.mjs <account>                # deploy; needs ../vault-deploy-v6/progress.json (or V6_DIR)
node deploy.mjs <account> prices         # refresh the test prices, which expire after 48 hours
GUARDIAN_URL=https://<guardian> node deploy.mjs <account> demo
node deploy.mjs <account> autonav        # let the guardian keep the vault's NAV fresh (30 days)
```

`autonav` (DEMO) signs, as leader, a 30-day consent for the hosted guardian to post the vault's
NAVs, and gives it the vault's pool key. The guardian checks every 10 minutes and posts a NAV once
the last one is past half the vault's NAV age limit, finding the vault's notes in the test pool
itself. It also keeps the test prices from going stale. `VAULT` and `POOL_KEY` pick another vault
you lead. The Lead page has the same thing as a button, for 30 days up to a year. The guardian
keeps the consent in MongoDB when the service has `MONGODB_URI` set (`MONGODB_DB` picks the
database, else the one in the URI, else `veilfund`), so it survives redeploys. Without it the
consent sits in the data folder, which needs an attached Railway volume to last.

`demo` creates a vault on the demo factory with you as leader, stakes, deposits from a second
wallet, shields into the test pool, posts a NAV, trades through a fresh shadow account,
unshields, requests a withdrawal, posts a second NAV and has the depositor pay out their own
withdrawal. Every pool action is co-signed by the hosted guardian.

The script is resumable through `progress.json`. It writes `guardian.env` (the Railway
variables), `pool-key.json` and `deployments-v7.json`. The first two hold keys and are
gitignored. On the test pool the vault's pool key travels in pool calls, so treat it as public.

`DRY_RUN=1 node deploy.mjs <address>` checks everything it builds without touching the chain.
