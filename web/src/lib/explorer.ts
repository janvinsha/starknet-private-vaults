import type { NetworkName } from "@/lib/config";

const VOYAGER: Record<NetworkName, string> = {
  sepolia: "https://sepolia.voyager.online",
  mainnet: "https://voyager.online",
};

export function txUrl(network: NetworkName, hash: string): string {
  return `${VOYAGER[network]}/tx/${hash}`;
}

export function contractUrl(network: NetworkName, address: string): string {
  return `${VOYAGER[network]}/contract/${address}`;
}
