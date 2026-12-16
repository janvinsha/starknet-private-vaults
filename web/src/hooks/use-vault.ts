"use client";

import { useQuery } from "@tanstack/react-query";

import { useVaultClient } from "@/components/providers";
import { useWallet } from "@/components/wallet/wallet-provider";

const REFRESH_MS = 15_000;

export const vaultKeys = {
  all: ["vault"] as const,
  overview: (vault: string) => ["vault", vault, "overview"] as const,
  position: (vault: string, user: string) => ["vault", vault, "position", user] as const,
};

export function useVaultOverview() {
  const vault = useVaultClient();
  return useQuery({
    queryKey: vaultKeys.overview(vault.address),
    queryFn: () => vault.overview(),
    refetchInterval: REFRESH_MS,
  });
}

/** The connected wallet's shares, asset balance and allowance, once the vault has loaded. */
export function usePosition() {
  const vault = useVaultClient();
  const { address } = useWallet();
  const overview = useVaultOverview();
  const asset = overview.data?.asset.address;
  return useQuery({
    queryKey: vaultKeys.position(vault.address, address ?? ""),
    queryFn: () => vault.position(address!, asset!),
    enabled: Boolean(address && asset),
    refetchInterval: REFRESH_MS,
  });
}
