"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { Call } from "starknet";

import { useApp } from "@/components/providers";
import { useWallet } from "@/components/wallet/wallet-provider";
import { vaultKeys } from "@/hooks/use-vault";
import { describeError } from "@/lib/errors";

export type TransactionState =
  | { status: "idle" }
  | { status: "signing" }
  | { status: "pending"; hash: string }
  | { status: "success"; hash: string }
  | { status: "error"; message: string; hash?: string };

/** Sends calls through the connected wallet, waits for inclusion and refreshes vault data. */
export function useTransaction() {
  const { provider } = useApp();
  const { account } = useWallet();
  const queryClient = useQueryClient();
  const [state, setState] = useState<TransactionState>({ status: "idle" });

  /** Resolves to the transaction hash once it succeeds, or null if it was refused or failed. */
  const send = useCallback(
    async (calls: Call[]): Promise<string | null> => {
      if (!account) {
        setState({ status: "error", message: "Connect a wallet first." });
        return null;
      }
      setState({ status: "signing" });
      let hash: string | undefined;
      try {
        ({ transaction_hash: hash } = await account.execute(calls));
        setState({ status: "pending", hash });
        const receipt = await provider.waitForTransaction(hash);
        if (!receipt.isSuccess()) {
          throw new Error(
            receipt.isReverted()
              ? (receipt.value.revert_reason ?? "Transaction reverted.")
              : "Transaction failed.",
          );
        }
        setState({ status: "success", hash });
        return hash;
      } catch (cause) {
        setState({ status: "error", message: describeError(cause), hash });
        return null;
      } finally {
        await queryClient.invalidateQueries({ queryKey: vaultKeys.all });
      }
    },
    [account, provider, queryClient],
  );

  const reset = useCallback(() => setState({ status: "idle" }), []);

  return { state, send, reset, busy: state.status === "signing" || state.status === "pending" };
}
