"use client";

import type { ReactNode } from "react";

import { NetworkGuard } from "@/components/network-guard";
import { Notice } from "@/components/ui";
import { useVaultOverview } from "@/hooks/use-vault";
import { describeError } from "@/lib/errors";
import type { VaultOverview } from "@/lib/vault-client";

/** Loads the vault once and renders its children with the result. */
export function VaultGate({ children }: { children: (vault: VaultOverview) => ReactNode }) {
  const overview = useVaultOverview();

  if (overview.isPending) {
    return <div className="h-40 animate-pulse rounded-2xl bg-slate-100" aria-label="Loading vault" />;
  }
  if (overview.isError) {
    return (
      <Notice tone="error">
        Could not read the vault: {describeError(overview.error)}. Check the vault address and RPC URL.
      </Notice>
    );
  }
  return (
    <div className="space-y-6">
      <NetworkGuard />
      {children(overview.data)}
    </div>
  );
}
