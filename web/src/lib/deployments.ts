import type { NetworkName } from "./config";

/**
 * The Veilfund factory on each network, from deployments/sepolia.json. Empty until the
 * private-only contracts are deployed; NEXT_PUBLIC_VAULT_FACTORY_ADDRESS overrides it.
 */
export const FACTORY_DEPLOYMENTS: Record<NetworkName, string | undefined> = {
  sepolia: undefined,
  mainnet: undefined,
};

export function factoryAddressFor(network: NetworkName): string | null {
  return FACTORY_DEPLOYMENTS[network] ?? null;
}
