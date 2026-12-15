"use client";

import { useApp } from "@/components/providers";
import { Notice } from "@/components/ui";
import type { TransactionState } from "@/hooks/use-transaction";
import { txUrl } from "@/lib/explorer";

export function TransactionStatus({ state, successText }: { state: TransactionState; successText: string }) {
  const { config } = useApp();
  if (state.status === "idle") return null;

  const link =
    "hash" in state && state.hash ? (
      <a className="ml-1 underline" href={txUrl(config.network, state.hash)} target="_blank" rel="noreferrer">
        View transaction
      </a>
    ) : null;

  switch (state.status) {
    case "signing":
      return <Notice>Confirm the transaction in your wallet.</Notice>;
    case "pending":
      return <Notice>Waiting for the network to include it.{link}</Notice>;
    case "success":
      return (
        <Notice tone="success">
          {successText}
          {link}
        </Notice>
      );
    case "error":
      return (
        <Notice tone="error">
          {state.message}
          {link}
        </Notice>
      );
  }
}
