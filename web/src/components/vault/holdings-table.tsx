import { Card } from "@/components/ui";
import { formatBps, formatUnits } from "@/lib/format";
import type { VaultOverview } from "@/lib/vault-client";
import { weightBps } from "@/lib/vault-math";

export function HoldingsTable({ vault }: { vault: VaultOverview }) {
  const { asset, totalAssets } = vault;
  return (
    <Card title="Holdings">
      <table className="w-full text-sm">
        <thead className="text-left text-slate-500">
          <tr>
            <th className="pb-2 font-medium">Token</th>
            <th className="pb-2 text-right font-medium">Balance</th>
            <th className="pb-2 text-right font-medium">Value ({asset.symbol})</th>
            <th className="pb-2 text-right font-medium">Weight</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">
          {vault.holdings.map((holding) => (
            <tr key={holding.address}>
              <td className="py-2 font-medium text-slate-900">{holding.symbol}</td>
              <td className="py-2 text-right">{formatUnits(holding.balance, holding.decimals)}</td>
              <td className="py-2 text-right">{formatUnits(holding.valueInAsset, asset.decimals, 2)}</td>
              <td className="py-2 text-right">
                {totalAssets === 0n ? "—" : formatBps(weightBps(holding.valueInAsset, totalAssets))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
