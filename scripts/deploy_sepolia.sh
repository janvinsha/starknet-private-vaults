#!/usr/bin/env bash
# Deploys a demo vault to Starknet Sepolia: mock USDC, WETH and STRK, a mock price oracle,
# a mock swap venue with liquidity, and a USDC vault that tracks all three tokens.
#
# Requires an sncast account funded with Sepolia STRK for fees.
#
# Usage:
#   ACCOUNT=<sncast account> RPC_URL=<sepolia rpc url> OWNER=<address of ACCOUNT> \
#     scripts/deploy_sepolia.sh
#
# Optional: LEADER and TREASURY (both default to OWNER).
set -euo pipefail

: "${ACCOUNT:?set ACCOUNT to an sncast account name}"
: "${RPC_URL:?set RPC_URL to a Starknet Sepolia RPC endpoint}"
: "${OWNER:?set OWNER to the address of ACCOUNT, which becomes the vault owner}"
LEADER="${LEADER:-$OWNER}"
TREASURY="${TREASURY:-$OWNER}"

deploy() {
  sncast --account "$ACCOUNT" deploy --url "$RPC_URL" --json \
    --contract-name "$1" --arguments "$2" |
    jq -r 'select(.contract_address != null) | .contract_address' | tail -n 1
}

invoke() {
  sncast --account "$ACCOUNT" invoke --url "$RPC_URL" \
    --contract-address "$1" --function "$2" --arguments "$3" >/dev/null
}

echo "Building..."
scarb build

echo "Deploying mock tokens..."
USDC=$(deploy MockERC20 '"Mock USD Coin", "mUSDC", 6')
WETH=$(deploy MockERC20 '"Mock Wrapped Ether", "mWETH", 18')
STRK=$(deploy MockERC20 '"Mock Starknet Token", "mSTRK", 18')

echo "Deploying mock oracle and swap venue..."
ORACLE=$(deploy MockPriceOracle '')
# USD value of one base unit, scaled by 1e30.
invoke "$ORACLE" set_price "$USDC, 1000000000000000000000000"
invoke "$ORACLE" set_price "$WETH, 3000000000000000"
invoke "$ORACLE" set_price "$STRK, 500000000000"

ADAPTER=$(deploy MockSwapAdapter "$ORACLE")
invoke "$USDC" mint "$ADAPTER, 10000000000000"
invoke "$WETH" mint "$ADAPTER, 1000000000000000000000"
invoke "$STRK" mint "$ADAPTER, 10000000000000000000000000"

echo "Deploying vault..."
FEES='private_vaults::types::FeeConfig { entry_fee_bps: 50, exit_fee_bps: 50, management_fee_bps: 200 }'
VAULT=$(deploy CopyTradingVault \
  "\"Copy Vault mUSDC\", \"cvUSDC\", $USDC, $OWNER, $LEADER, $TREASURY, $ADAPTER, $ORACLE, $FEES, 100")

echo "Allowing WETH and STRK..."
invoke "$VAULT" add_token "$WETH"
invoke "$VAULT" add_token "$STRK"

mkdir -p deployments
cat > deployments/sepolia.json <<JSON
{
  "network": "sepolia",
  "vault": "$VAULT",
  "usdc": "$USDC",
  "weth": "$WETH",
  "strk": "$STRK",
  "price_oracle": "$ORACLE",
  "swap_adapter": "$ADAPTER"
}
JSON

echo "Done. Addresses saved to deployments/sepolia.json."
echo
echo "For the web app, put these in web/.env.local:"
echo "  NEXT_PUBLIC_STARKNET_NETWORK=sepolia"
echo "  NEXT_PUBLIC_STARKNET_RPC_URL=$RPC_URL"
echo "  NEXT_PUBLIC_VAULT_ADDRESS=$VAULT"
echo "  NEXT_PUBLIC_TEST_FAUCET=true"
