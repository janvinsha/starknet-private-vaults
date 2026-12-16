import type { NetworkName } from "./config";

/** The private vault deployed on each network, from deployments/sepolia-private.json. */
export const PRIVATE_VAULT_DEPLOYMENTS: Record<NetworkName, string | undefined> = {
  sepolia: "0x0641f2074cc843c5c39cec4db304dc99a8999cad9ea6ea7d3767685f6d3cfb9d",
  mainnet: undefined,
};

/** The private vault to show: the environment's address, or the network's deployment. */
export function privateVaultAddress(network: NetworkName, configured?: string): string {
  return configured?.trim() || PRIVATE_VAULT_DEPLOYMENTS[network] || "";
}

/** The VaultFactory deployed on each network, from deployments/sepolia-factory.json. */
export const FACTORY_DEPLOYMENTS: Record<NetworkName, string | undefined> = {
  sepolia: "0x008234be92881ff30731bb38979682ea5c3ccc126dc133df0acbd960f5d26f12",
  mainnet: undefined,
};

export function factoryAddressFor(network: NetworkName): string | null {
  return FACTORY_DEPLOYMENTS[network] ?? null;
}
