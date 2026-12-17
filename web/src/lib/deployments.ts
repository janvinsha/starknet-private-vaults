import type { NetworkName } from "./config";

/**
 * The Veilfund factory on each network, from deployments/sepolia.json.
 * NEXT_PUBLIC_VAULT_FACTORY_ADDRESS overrides it.
 */
export const FACTORY_DEPLOYMENTS: Record<NetworkName, string | undefined> = {
  sepolia: "0x5af389f79a531044de172a68b7908f40cd08632e3dd5524282c36aea99a0050",
  mainnet: undefined,
};

export function factoryAddressFor(network: NetworkName): string | null {
  return FACTORY_DEPLOYMENTS[network] ?? null;
}
