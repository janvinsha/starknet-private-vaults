"use client";

import type { ReactNode } from "react";

import { useApp } from "@/components/providers";
import { Card } from "@/components/ui";
import { contractUrl } from "@/lib/explorer";
import { formatBps, formatUnits, shortAddress } from "@/lib/format";
import type { VaultOverview } from "@/lib/vault-client";
import { sharesValue } from "@/lib/vault-math";

/** Fees, trading limits and the accounts that control the vault. */
export function VaultTerms({ vault }: { vault: VaultOverview }) {
  const { config, factory } = useApp();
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
    [
      "Leader's own stake",
      `${formatUnits(sharesValue(vault.leaderShares, vault.totalAssets, vault.totalSupply), vault.asset.decimals, 2)} ${vault.asset.symbol}`,
    ],
    ["Fees go to", vault.treasury === vault.leader ? <>the leader</> : link(vault.treasury)],
    [
      "Who can change these terms",
      factory && vault.owner === factory.address ? (
        <>No one, they were fixed at creation</>
      ) : (
        link(vault.owner)
      ),
    ],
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
