"use client";

import { useApp } from "@/components/providers";
import { Button, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";

/** Warns when the wallet is on a different Starknet network than the vault. */
export function NetworkGuard() {
  const { config } = useApp();
  const { address, chainId, switchChain } = useWallet();
  if (!address || !chainId || BigInt(chainId) === BigInt(config.chainId)) return null;

  return (
    <Notice tone="warning">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>Your wallet is on another network. This vault lives on Starknet {config.network}.</span>
        <Button variant="secondary" onClick={() => switchChain(config.chainId)}>
          Switch to {config.network}
        </Button>
      </div>
    </Notice>
  );
}

/** True when a wallet is connected on the vault's network. */
export function useReadyToTransact(): boolean {
  const { config } = useApp();
  const { account, chainId } = useWallet();
  return Boolean(account && (!chainId || BigInt(chainId) === BigInt(config.chainId)));
}
