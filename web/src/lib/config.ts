import { constants, validateAndParseAddress } from "starknet";

import { DEPLOYMENT } from "@/lib/deployment";

export type NetworkName = "sepolia" | "mainnet";

const CHAIN_IDS: Record<NetworkName, constants.StarknetChainId> = {
  sepolia: constants.StarknetChainId.SN_SEPOLIA,
  mainnet: constants.StarknetChainId.SN_MAIN,
};

export type AppConfig = {
  network: NetworkName;
  chainId: constants.StarknetChainId;
  rpcUrl: string;
  /** The public CopyTradingVault, when one is configured. Empty when not. */
  vaultAddress: string;
  /** True when NEXT_PUBLIC_VAULT_ADDRESS names a public vault for the Public and Trade pages. */
  publicVault: boolean;
  /** The private vault, from `src/config/sepolia-private.json`. */
  privateVaultAddress: string;
  /** Shows a button that mints test units of the base asset. Only for mock tokens on testnet. */
  testFaucet: boolean;
};

export type ConfigResult = { ok: true; config: AppConfig } | { ok: false; problems: string[] };

/**
 * Reads the public environment. Next.js inlines `process.env.NEXT_PUBLIC_*` at build time, so each
 * variable is referenced by its full name.
 */
export function readConfig(
  env: Record<string, string | undefined> = {
    NEXT_PUBLIC_STARKNET_NETWORK: process.env.NEXT_PUBLIC_STARKNET_NETWORK,
    NEXT_PUBLIC_STARKNET_RPC_URL: process.env.NEXT_PUBLIC_STARKNET_RPC_URL,
    NEXT_PUBLIC_VAULT_ADDRESS: process.env.NEXT_PUBLIC_VAULT_ADDRESS,
    NEXT_PUBLIC_TEST_FAUCET: process.env.NEXT_PUBLIC_TEST_FAUCET,
  },
): ConfigResult {
  const problems: string[] = [];

  const network = (env.NEXT_PUBLIC_STARKNET_NETWORK || DEPLOYMENT.network).trim().toLowerCase();
  if (network !== "sepolia" && network !== "mainnet") {
    problems.push("NEXT_PUBLIC_STARKNET_NETWORK must be sepolia or mainnet.");
  }

  const rpcUrl = env.NEXT_PUBLIC_STARKNET_RPC_URL?.trim() || DEPLOYMENT.rpcUrl;
  if (!/^https?:\/\//.test(rpcUrl)) {
    problems.push("NEXT_PUBLIC_STARKNET_RPC_URL must be an http(s) Starknet RPC endpoint.");
  }

  let vaultAddress = "";
  const publicVaultText = env.NEXT_PUBLIC_VAULT_ADDRESS?.trim() ?? "";
  if (publicVaultText) {
    try {
      vaultAddress = validateAndParseAddress(publicVaultText);
      if (BigInt(vaultAddress) === 0n) throw new Error("zero");
    } catch {
      vaultAddress = "";
      problems.push("NEXT_PUBLIC_VAULT_ADDRESS must be the deployed public vault's address, or empty.");
    }
  }

  if (network !== DEPLOYMENT.network) {
    problems.push(`The private vault deployment is on ${DEPLOYMENT.network}; set the network to match.`);
  }

  const testFaucet = env.NEXT_PUBLIC_TEST_FAUCET?.trim().toLowerCase() === "true";
  if (testFaucet && network === "mainnet") {
    problems.push("NEXT_PUBLIC_TEST_FAUCET only works on sepolia.");
  }

  if (problems.length > 0) return { ok: false, problems };
  const name = network as NetworkName;
  return {
    ok: true,
    config: {
      network: name,
      chainId: CHAIN_IDS[name],
      rpcUrl,
      vaultAddress,
      publicVault: vaultAddress !== "",
      privateVaultAddress: DEPLOYMENT.contracts.vault,
      testFaucet,
    },
  };
}
