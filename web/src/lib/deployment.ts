import { validateAndParseAddress } from "starknet";

import deploymentJson from "@/config/sepolia-private.json";

/**
 * The private vault deployment the app reads and writes. Every contract address lives in
 * `src/config/sepolia-private.json`, so moving to a new deployment (for example the real STRK20
 * privacy pool in place of the test pool) means editing that one file.
 */

export const CONTRACT_KEYS = [
  "vault",
  "usdc",
  "oracle",
  "pool",
  "registry",
  "adapter",
  "vaultAccount",
  "anonymizer",
] as const;

export type ContractKey = (typeof CONTRACT_KEYS)[number];

export type PrivateDeployment = {
  network: "sepolia" | "mainnet";
  rpcUrl: string;
  /** True while the pool, NAV verifier, oracle and USDC are test stand-ins. */
  mocks: boolean;
  contracts: Record<ContractKey, string>;
};

export const CONTRACT_LABELS: Record<ContractKey, string> = {
  vault: "Private copy vault",
  usdc: "Test USDC",
  oracle: "Price oracle",
  pool: "Privacy pool",
  registry: "NAV proof registry",
  adapter: "Swap adapter",
  vaultAccount: "Vault trading account",
  anonymizer: "Swap anonymizer",
};

export function parseDeployment(raw: unknown): PrivateDeployment {
  const value = raw as Partial<PrivateDeployment> & { contracts?: Partial<Record<string, unknown>> };
  if (value.network !== "sepolia" && value.network !== "mainnet") {
    throw new Error("deployment: network must be sepolia or mainnet");
  }
  if (typeof value.rpcUrl !== "string" || !/^https?:\/\//.test(value.rpcUrl)) {
    throw new Error("deployment: rpcUrl must be an http(s) URL");
  }
  const contracts = {} as Record<ContractKey, string>;
  for (const key of CONTRACT_KEYS) {
    const address = value.contracts?.[key];
    if (typeof address !== "string") throw new Error(`deployment: missing contracts.${key}`);
    contracts[key] = validateAndParseAddress(address);
  }
  return { network: value.network, rpcUrl: value.rpcUrl, mocks: value.mocks !== false, contracts };
}

export const DEPLOYMENT: PrivateDeployment = parseDeployment(deploymentJson);

/** True when `address` is one of the deployment's contracts. */
export function isDeploymentContract(address: string, deployment = DEPLOYMENT): boolean {
  try {
    const parsed = BigInt(address);
    return Object.values(deployment.contracts).some((known) => BigInt(known) === parsed);
  } catch {
    return false;
  }
}
