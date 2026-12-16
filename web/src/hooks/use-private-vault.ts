"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useApp } from "@/components/providers";
import { useWallet } from "@/components/wallet/wallet-provider";
import { DEPLOYMENT } from "@/lib/deployment";
import { sharesToAssets } from "@/lib/nav-operator";
import { FeltReader, PrivateVaultClient, readText } from "@/lib/private-vault-client";

const REFRESH_MS = 15_000;

export const privateKeys = {
  overview: (vault: string) => ["vault", "private", vault, "overview"] as const,
  position: (vault: string, user: string) => ["vault", "private", vault, "position", user] as const,
};

export function usePrivateVaultClient(): PrivateVaultClient {
  const { provider, config } = useApp();
  return useMemo(() => new PrivateVaultClient(config.privateVaultAddress, provider), [config, provider]);
}

export type PrivateOverview = Awaited<ReturnType<typeof readOverview>>;

async function readOverview(client: PrivateVaultClient, provider: ReturnType<typeof useApp>["provider"]) {
  const asset = await client.asset();
  const token = (entrypoint: string) => provider.callContract({ contractAddress: asset.address, entrypoint });
  const [
    assetSymbol,
    name,
    shareDecimals,
    totalSupply,
    totalAssets,
    flags,
    record,
    checkpoints,
    guards,
    fees,
    guardian,
    leader,
    navVerifier,
    poolRoots,
    snapshot,
  ] = await Promise.all([
    token("symbol").then(readText, () => "USDC"),
    provider
      .callContract({ contractAddress: client.vaultAddress, entrypoint: "name" })
      .then(readText, () => ""),
    client.shareDecimals(),
    client.totalSupply(),
    client.totalAssets(),
    client.flags(),
    client.trackRecord(),
    client.recentCheckpoints(12),
    client.guards(),
    client.feeConfig(),
    client.guardian(),
    client.leader(),
    client.navVerifier(),
    client.poolRoots(),
    client.latestSnapshot(),
  ]);
  const latest = checkpoints.at(-1) ?? null;
  const oneShare = 10n ** BigInt(shareDecimals);
  return {
    asset: { ...asset, symbol: assetSymbol || "USDC" },
    name: name || "Private copy vault",
    shareDecimals,
    totalSupply,
    totalAssets,
    flags,
    record,
    checkpoints,
    latest,
    /** Base asset per whole share at the latest proven NAV. */
    sharePrice: latest ? sharesToAssets(oneShare, latest.nav, latest.totalSupply) : null,
    guards,
    fees,
    guardian,
    leader,
    snapshot,
    /** True when the vault checks NAV proofs against this deployment's test registry and pool. */
    testProofs:
      DEPLOYMENT.mocks &&
      BigInt(navVerifier) === BigInt(DEPLOYMENT.contracts.registry) &&
      BigInt(poolRoots) === BigInt(DEPLOYMENT.contracts.pool),
  };
}

export function usePrivateOverview() {
  const { provider } = useApp();
  const client = usePrivateVaultClient();
  return useQuery({
    queryKey: privateKeys.overview(client.vaultAddress),
    queryFn: () => readOverview(client, provider),
    refetchInterval: REFRESH_MS,
  });
}

export function usePrivatePosition(overview: PrivateOverview | undefined) {
  const { provider } = useApp();
  const { address } = useWallet();
  const client = usePrivateVaultClient();
  return useQuery({
    queryKey: privateKeys.position(client.vaultAddress, address ?? ""),
    enabled: Boolean(address && overview),
    refetchInterval: REFRESH_MS,
    queryFn: async () => {
      const owner = address!;
      const [assetBalance, shares, requests] = await Promise.all([
        provider
          .callContract({
            contractAddress: overview!.asset.address,
            entrypoint: "balance_of",
            calldata: [owner],
          })
          .then((result) => new FeltReader(result).u256()),
        client.balanceOf(owner),
        client.withdrawals(),
      ]);
      const value = shares > 0n && overview!.latest ? await client.previewWithdrawal(shares) : 0n;
      const mine = requests.filter((request) => BigInt(request.owner) === BigInt(owner));
      return {
        assetBalance,
        shares,
        value,
        withdrawals: mine,
        allPending: requests.filter((r) => r.status === "pending"),
      };
    },
  });
}
