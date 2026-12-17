"use client";

import { Card, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useCheckpoints, usePosition } from "@/hooks/use-vault";
import { formatBps, formatUnits } from "@/lib/format";
import { depositorStatement } from "@/lib/metrics";
import type { VaultSummary } from "@/lib/vault";

const dateOf = (seconds: bigint) =>
  new Date(Number(seconds) * 1000).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

/** The connected wallet's statement: what its shares were worth at every proven NAV. */
export function StatementCard({ vault }: { vault: VaultSummary }) {
  const { address } = useWallet();
  const position = usePosition();
  const checkpoints = useCheckpoints();
  if (!address) return null;

  const shares = position.data?.shares ?? 0n;
  const statement =
    shares > 0n ? depositorStatement(shares, checkpoints.data ?? [], vault.fees.exitFeeBps) : null;
  const { asset } = vault;

  return (
    <Card title="Your statement">
      {shares === 0n ? (
        <p className="text-ink-2 text-[13px]">You hold no {vault.symbol} in this wallet.</p>
      ) : !statement ? (
        <p className="text-ink-2 text-[13px]">
          You hold {formatUnits(shares, vault.shareDecimals)} {vault.symbol}. Their value shows here once the
          guardian proves the vault&apos;s first NAV.
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-ink text-[13px]">
            {formatUnits(shares, vault.shareDecimals)} {vault.symbol}, worth{" "}
            <span className="font-mono tabular-nums">
              {formatUnits(statement.value, asset.decimals)} {asset.symbol}
            </span>{" "}
            at the latest proven NAV after the exit fee. Share price {statement.returnBps >= 0 ? "+" : ""}
            {formatBps(statement.returnBps)} since the first proof.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-ink-2 text-xs">
                <tr>
                  <th className="py-1 pr-4 font-medium">Epoch</th>
                  <th className="py-1 pr-4 font-medium">Proven on</th>
                  <th className="py-1 font-medium">Value of your shares</th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {[...statement.history].reverse().map((h) => (
                  <tr key={h.epoch.toString()} className="border-line border-t">
                    <td className="py-1 pr-4">{h.epoch.toString()}</td>
                    <td className="py-1 pr-4">{dateOf(h.timestamp)}</td>
                    <td className="py-1">
                      {formatUnits(h.value, asset.decimals)} {asset.symbol}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Notice>
            Every figure here comes from proven NAV checkpoints on chain, so anyone can rebuild this statement
            for any share balance. Use the Verify page to share it with an accountant.
          </Notice>
        </div>
      )}
    </Card>
  );
}
