import { Card } from "@/components/ui";
import { formatBps, formatUnits, shortAddress } from "@/lib/format";
import type { VaultOverview } from "@/lib/vault-client";
import { weightBps } from "@/lib/vault-math";

export function HoldingsTable({ vault }: { vault: VaultOverview }) {
  const { asset, totalAssets } = vault;
  return (
    <Card title="Holdings" flush>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-line bg-paper text-ink-2 border-b text-xs">
              <th className="px-4 py-2 text-left font-medium">Token</th>
              <th className="px-4 py-2 text-right font-medium">Balance</th>
              <th className="px-4 py-2 text-right font-medium">Value, {asset.symbol}</th>
              <th className="px-4 py-2 text-right font-medium">Weight</th>
            </tr>
          </thead>
          <tbody className="divide-line divide-y font-mono text-[13px] tabular-nums">
            {vault.holdings.map((holding) => {
              const weight = totalAssets === 0n ? null : weightBps(holding.valueInAsset, totalAssets);
              return (
                <tr key={holding.address}>
                  <td className="px-4 py-2 whitespace-nowrap">
                    <span className="text-ink font-sans text-sm font-medium">{holding.symbol}</span>
                    <span className="text-muted ml-2 text-xs">{shortAddress(holding.address)}</span>
                  </td>
                  <td className="px-4 py-2 text-right">{formatUnits(holding.balance, holding.decimals)}</td>
                  <td className="px-4 py-2 text-right">
                    {formatUnits(holding.valueInAsset, asset.decimals, 2)}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {weight === null ? (
                      <span className="text-muted">—</span>
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        <span className="bg-line hidden h-1 w-12 sm:block">
                          <span
                            className="bg-accent block h-full"
                            style={{ width: `${Math.min(weight / 100, 100)}%` }}
                          />
                        </span>
                        <span className="w-14">{formatBps(weight)}</span>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-line-strong border-t font-mono text-[13px] tabular-nums">
              <th scope="row" className="text-ink px-4 py-2 text-left font-sans text-sm font-medium">
                Total
              </th>
              <td />
              <td className="px-4 py-2 text-right font-medium">
                {formatUnits(totalAssets, asset.decimals, 2)}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}
