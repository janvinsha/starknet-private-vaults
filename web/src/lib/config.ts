import { constants, validateAndParseAddress } from "starknet";

import { factoryAddressFor } from "./deployments";

export type NetworkName = "sepolia" | "mainnet";

const CHAIN_IDS: Record<NetworkName, constants.StarknetChainId> = {
  sepolia: constants.StarknetChainId.SN_SEPOLIA,
  mainnet: constants.StarknetChainId.SN_MAIN,
};

export type AppConfig = {
  network: NetworkName;
  chainId: constants.StarknetChainId;
  rpcUrl: string;
  vaultAddress: string;
  /** VaultFactory that lets any wallet open and lead a vault. Null hides the explorer's list. */
  factoryAddress: string | null;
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
    NEXT_PUBLIC_VAULT_FACTORY_ADDRESS: process.env.NEXT_PUBLIC_VAULT_FACTORY_ADDRESS,
  },
): ConfigResult {
  const problems: string[] = [];

  const network = (env.NEXT_PUBLIC_STARKNET_NETWORK ?? "sepolia").trim().toLowerCase();
  if (network !== "sepolia" && network !== "mainnet") {
    problems.push("NEXT_PUBLIC_STARKNET_NETWORK must be sepolia or mainnet.");
  }

  const rpcUrl = env.NEXT_PUBLIC_STARKNET_RPC_URL?.trim() ?? "";
  if (!/^https?:\/\//.test(rpcUrl)) {
    problems.push("NEXT_PUBLIC_STARKNET_RPC_URL must be an http(s) Starknet RPC endpoint.");
  }

  let vaultAddress = "";
  try {
    vaultAddress = validateAndParseAddress(env.NEXT_PUBLIC_VAULT_ADDRESS?.trim() || "");
    if (BigInt(vaultAddress) === 0n) throw new Error("zero");
  } catch {
    problems.push("NEXT_PUBLIC_VAULT_ADDRESS must be the deployed vault's address.");
  }

  const factoryText = env.NEXT_PUBLIC_VAULT_FACTORY_ADDRESS?.trim() ?? "";
  let factoryAddress: string | null = null;
  if (factoryText) {
    try {
      factoryAddress = validateAndParseAddress(factoryText);
      if (BigInt(factoryAddress) === 0n) throw new Error("zero");
    } catch {
      problems.push("NEXT_PUBLIC_VAULT_FACTORY_ADDRESS must be the deployed factory's address, or empty.");
    }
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
      factoryAddress: factoryAddress ?? factoryAddressFor(name),
      testFaucet,
    },
  };
}
