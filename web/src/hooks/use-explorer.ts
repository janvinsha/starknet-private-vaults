"use client";

import { useQuery } from "@tanstack/react-query";

import { useApp } from "@/components/providers";
import { privateVaultAddress } from "@/lib/deployments";
import { PrivateVaultClient } from "@/lib/private-vault-client";
import { VaultClient } from "@/lib/vault-client";
import { fromPrivate, fromPublic, type ExplorerVault } from "@/lib/vault-explorer";

export type ExplorerData = {
  vaults: ExplorerVault[];
  /** Vaults that exist but could not be read just now. */
  unreadable: string[];
  /** Null when no factory is configured on this network yet. */
  factory: string | null;
};

/** Every vault a follower can join: the factory's public vaults and the private vault. */
export function useExplorer() {
  const { config, provider, factory } = useApp();
  const privateAddress = privateVaultAddress(config.network, process.env.NEXT_PUBLIC_PRIVATE_VAULT_ADDRESS);
  return useQuery({
    queryKey: ["vault", "explorer", factory?.address ?? "", privateAddress],
    refetchInterval: 30_000,
    queryFn: async (): Promise<ExplorerData> => {
      const addresses = factory ? await factory.allVaults() : [];
      const reads = await Promise.allSettled([
        ...addresses.map(async (address, index) =>
          fromPublic(await new VaultClient(address, provider).summary(), index),
        ),
        ...(privateAddress
          ? [new PrivateVaultClient(privateAddress, provider).summary().then(fromPrivate)]
          : []),
      ]);
      const vaults: ExplorerVault[] = [];
      const unreadable: string[] = [];
      reads.forEach((read, i) => {
        if (read.status === "fulfilled") vaults.push(read.value);
        else unreadable.push(addresses[i] ?? privateAddress);
      });
      return { vaults, unreadable, factory: factory?.address ?? null };
    },
  });
}

/** Vaults the given wallet leads, from the factory. */
export function useLedVaults(leader: string | undefined) {
  const { factory } = useApp();
  return useQuery({
    queryKey: ["vault", "led", factory?.address ?? "", leader ?? ""],
    enabled: Boolean(factory && leader),
    queryFn: () => factory!.vaultsOf(leader!),
  });
}
