"use client";

import type { ReactNode } from "react";

import { NetworkGuard } from "@/components/network-guard";
import { useApp, useVaultClient } from "@/components/providers";
import { Notice } from "@/components/ui";
import { useVaultSummary } from "@/hooks/use-vault";
import { describeError } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import type { VaultSummary } from "@/lib/vault";

/** Loads the vault once and renders its children with the result. */
export function VaultGate({ children }: { children: (vault: VaultSummary) => ReactNode }) {
  const { config } = useApp();
  const client = useVaultClient();
  const summary = useVaultSummary();

  if (summary.isPending) {
    return (
      <p className="text-muted font-mono text-xs">
        Reading vault {shortAddress(client.address)} on Starknet {config.network}…
      </p>
    );
  }
  if (summary.isError) {
    return (
      <Notice tone="error">
        Could not read the vault: {describeError(summary.error)}. Check the address and the RPC URL.
      </Notice>
    );
  }
  return (
    <div className="space-y-5">
      <NetworkGuard />
      {children(summary.data)}
    </div>
  );
}
