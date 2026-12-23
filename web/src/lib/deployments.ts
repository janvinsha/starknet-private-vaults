import type { NetworkName } from "./config";

/**
 * The Veilfund factory on each network, from deployments/sepolia.json.
 * NEXT_PUBLIC_VAULT_FACTORY_ADDRESS overrides it.
 */
export const FACTORY_DEPLOYMENTS: Record<NetworkName, string | undefined> = {
  sepolia: "0x61188a269b105c9a7cf7483f806629f1cad476f41e519feab8313496df990a3",
  mainnet: undefined,
};

export function factoryAddressFor(network: NetworkName): string | null {
  return FACTORY_DEPLOYMENTS[network] ?? null;
}
