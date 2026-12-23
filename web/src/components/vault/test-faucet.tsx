"use client";

import { useReadyToTransact } from "@/components/network-guard";
import { useApp } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { Button } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useTransaction } from "@/hooks/use-transaction";
import { u256 } from "@/lib/felt";
import type { TokenInfo } from "@/lib/vault";

const FAUCET_WHOLE_UNITS = 1_000n;

/** On testnet, mints units of the vault's mock base asset to the connected wallet. */
export function TestFaucet({ asset }: { asset: TokenInfo }) {
  const { config } = useApp();
  const { address } = useWallet();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  if (!config.testFaucet || !address) return null;

  const amount = FAUCET_WHOLE_UNITS * 10n ** BigInt(asset.decimals);
  const call = { contractAddress: asset.address, entrypoint: "mint", calldata: [address, ...u256(amount)] };

  return (
    <div className="border-line mt-4 space-y-2 border-t pt-4">
      <Button
        variant="secondary"
        className="w-full"
        disabled={!ready || tx.busy}
        onClick={() => tx.send([call])}
      >
        Mint {FAUCET_WHOLE_UNITS.toLocaleString("en-US")} test {asset.symbol}
      </Button>
      <TransactionStatus state={tx.state} successText={`Test ${asset.symbol} sent to your wallet.`} />
    </div>
  );
}
