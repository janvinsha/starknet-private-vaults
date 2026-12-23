"use client";

import { useQuery } from "@tanstack/react-query";

import { useApp } from "@/components/providers";
import { metricsOf, type ExplorerRow } from "@/lib/metrics";
import { VaultClient, tokenInfo } from "@/lib/vault";

export type ExplorerData = {
  rows: ExplorerRow[];
  /** Vaults that exist but could not be read just now. */
  unreadable: string[];
};

/** Every vault the factory created, with its proven performance. */
export function useExplorer() {
  const { provider, factory } = useApp();
  return useQuery({
    queryKey: ["vault", "explorer", factory?.address ?? ""],
    enabled: Boolean(factory),
    refetchInterval: 30_000,
    queryFn: async (): Promise<ExplorerData> => {
      const addresses = await factory!.allVaults();
      const reads = await Promise.allSettled(
        addresses.map(async (address) => {
          const client = new VaultClient(address, provider);
          const [summary, checkpoints] = await Promise.all([client.summary(), client.checkpoints()]);
          return { summary, metrics: metricsOf(summary.record, checkpoints) };
        }),
      );
      const rows: ExplorerRow[] = [];
      const unreadable: string[] = [];
      reads.forEach((read, i) => {
        if (read.status === "fulfilled") rows.push(read.value);
        else unreadable.push(addresses[i]!);
      });
      return { rows, unreadable };
    },
  });
}

/** Vaults the given wallet leads. */
export function useLedVaults(leader: string | null) {
  const { factory } = useApp();
  return useQuery({
    queryKey: ["vault", "led", factory?.address ?? "", leader ?? ""],
    enabled: Boolean(factory && leader),
    queryFn: () => factory!.vaultsOf(leader!),
  });
}

/** Tokens a vault can be created with, from the factory. */
export function useAllowedTokens() {
  const { factory, provider } = useApp();
  return useQuery({
    queryKey: ["factory", factory?.address ?? "", "tokens"],
    enabled: Boolean(factory),
    staleTime: Infinity,
    queryFn: async () => {
      const feeds = await factory!.allowedTokens();
      return Promise.all(
        feeds.map(async (feed) => ({ ...feed, ...(await tokenInfo(provider, feed.token)) })),
      );
    },
  });
}

/** The factory's guardian and whether NAVs need a STARK proof or go through the demo verifier. */
export function useFactoryTerms() {
  const { factory } = useApp();
  return useQuery({
    queryKey: ["factory", factory?.address ?? "", "terms"],
    enabled: Boolean(factory),
    staleTime: 60_000,
    queryFn: async () => {
      const [guardian, verifier] = await Promise.all([factory!.guardian(), factory!.navVerifier()]);
      return { guardian, demoNav: BigInt(verifier) !== 0n };
    },
  });
}
