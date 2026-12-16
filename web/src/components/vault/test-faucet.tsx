"use client";

import { useApp, useVaultClient } from "@/components/providers";
import { useReadyToTransact } from "@/components/network-guard";
import { TransactionStatus } from "@/components/transaction-status";
import { Button } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useTransaction } from "@/hooks/use-transaction";
import type { VaultOverview } from "@/lib/vault-client";

const FAUCET_WHOLE_UNITS = 1_000n;

/** Mints test units of the vault's mock base asset to the connected wallet. */
export function TestFaucet({ vault }: { vault: VaultOverview }) {
  const { config } = useApp();
  const client = useVaultClient();
  const { address } = useWallet();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  if (!config.testFaucet || !address) return null;

  const { asset } = vault;
  const amount = FAUCET_WHOLE_UNITS * 10n ** BigInt(asset.decimals);

  return (
    <div className="border-line mt-4 space-y-2 border-t pt-4">
      <Button
        variant="secondary"
        className="w-full"
        disabled={!ready || tx.busy}
        onClick={() => tx.send([client.testMintCall(asset.address, address, amount)])}
      >
        Mint {FAUCET_WHOLE_UNITS.toLocaleString("en-US")} test {asset.symbol}
      </Button>
      <TransactionStatus state={tx.state} successText={`Test ${asset.symbol} sent to your wallet.`} />
    </div>
  );
}
