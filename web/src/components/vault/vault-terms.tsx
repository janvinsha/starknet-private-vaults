"use client";

import type { ReactNode } from "react";

import { useApp } from "@/components/providers";
import { Card } from "@/components/ui";
import { contractUrl } from "@/lib/explorer";
import { formatBps, shortAddress } from "@/lib/format";
import type { VaultOverview } from "@/lib/vault-client";

/** Fees, trading limits and the accounts that control the vault. */
export function VaultTerms({ vault }: { vault: VaultOverview }) {
  const { config } = useApp();
  const link = (address: string) => (
    <a
      href={contractUrl(config.network, address)}
      target="_blank"
      rel="noreferrer"
      className="hover:underline"
    >
      {shortAddress(address)}
    </a>
  );

  const rows: [string, ReactNode][] = [
    ["Entry fee", formatBps(vault.fees.entryFeeBps)],
    ["Exit fee", formatBps(vault.fees.exitFeeBps)],
    ["Management fee", `${formatBps(vault.fees.managementFeeBps)} a year`],
    ["Max slippage per trade", `${formatBps(vault.maxSlippageBps)} vs oracle`],
    ["Leader", link(vault.leader)],
    ["Price oracle", link(vault.priceOracle)],
  ];

  return (
    <Card title="Terms" flush>
      <table className="w-full">
        <tbody className="divide-line divide-y">
          {rows.map(([label, value]) => (
            <tr key={label}>
              <th scope="row" className="text-ink-2 px-4 py-2 text-left font-normal">
                {label}
              </th>
              <td className="text-ink px-4 py-2 text-right font-mono text-[13px] tabular-nums">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
