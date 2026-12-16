"use client";

import type { ReactNode } from "react";

import { NetworkGuard } from "@/components/network-guard";
import { useApp } from "@/components/providers";
import { Notice } from "@/components/ui";
import { useVaultOverview } from "@/hooks/use-vault";
import { describeError } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import type { VaultOverview } from "@/lib/vault-client";

/** Loads the public vault once and renders its children with the result. */
export function VaultGate({ children }: { children: (vault: VaultOverview) => ReactNode }) {
  const { config } = useApp();
  if (!config.publicVault) {
    return (
      <Notice tone="warning">
        No public vault is set. Put its address in NEXT_PUBLIC_VAULT_ADDRESS to use this page. The private
        vault is on the home page.
      </Notice>
    );
  }
  return <LoadedVault>{children}</LoadedVault>;
}

function LoadedVault({ children }: { children: (vault: VaultOverview) => ReactNode }) {
  const { config } = useApp();
  const overview = useVaultOverview();

  if (overview.isPending) {
    return (
      <p className="text-muted font-mono text-xs">
        Reading vault {shortAddress(config.vaultAddress)} on Starknet {config.network}…
      </p>
    );
  }
  if (overview.isError) {
    return (
      <Notice tone="error">
        Could not read the vault: {describeError(overview.error)}. Check the vault address and RPC URL.
      </Notice>
    );
  }
  return (
    <div className="space-y-5">
      <NetworkGuard />
      {children(overview.data)}
    </div>
  );
}
