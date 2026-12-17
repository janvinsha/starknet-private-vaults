"use client";

import { useQuery } from "@tanstack/react-query";

import { useVaultClient } from "@/components/providers";
import { useWallet } from "@/components/wallet/wallet-provider";

const REFRESH_MS = 15_000;

export const vaultKeys = {
  all: ["vault"] as const,
  summary: (vault: string) => ["vault", vault, "summary"] as const,
  checkpoints: (vault: string) => ["vault", vault, "checkpoints"] as const,
  position: (vault: string, user: string) => ["vault", vault, "position", user] as const,
};

export function useVaultSummary() {
  const vault = useVaultClient();
  return useQuery({
    queryKey: vaultKeys.summary(vault.address),
    queryFn: () => vault.summary(),
    refetchInterval: REFRESH_MS,
  });
}

/** Every proven NAV, oldest first. */
export function useCheckpoints() {
  const vault = useVaultClient();
  return useQuery({
    queryKey: vaultKeys.checkpoints(vault.address),
    queryFn: () => vault.checkpoints(),
    refetchInterval: 60_000,
  });
}

/** The connected wallet's shares, asset balance, allowance and withdrawal requests. */
export function usePosition() {
  const vault = useVaultClient();
  const { address } = useWallet();
  const summary = useVaultSummary();
  const asset = summary.data?.asset.address;
  const count = summary.data?.withdrawalCount;
  return useQuery({
    queryKey: [...vaultKeys.position(vault.address, address ?? ""), count?.toString()],
    queryFn: () => vault.position(address!, asset!, count!),
    enabled: Boolean(address && asset && count !== undefined),
    refetchInterval: REFRESH_MS,
  });
}

/** Withdrawal requests waiting for the guardian, oldest first. */
export function useWithdrawalQueue() {
  const vault = useVaultClient();
  const summary = useVaultSummary();
  const count = summary.data?.withdrawalCount;
  return useQuery({
    queryKey: [...vaultKeys.all, vault.address, "queue", count?.toString()],
    queryFn: () => vault.pendingWithdrawals(count!),
    enabled: count !== undefined,
    refetchInterval: REFRESH_MS,
  });
}
