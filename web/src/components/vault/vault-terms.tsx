"use client";

import type { ReactNode } from "react";

import { useApp } from "@/components/providers";
import { Card } from "@/components/ui";
import { contractUrl } from "@/lib/explorer";
import { formatBps, formatUnits, shortAddress } from "@/lib/format";
import { formatDuration } from "@/lib/vault-math";
import type { VaultSummary } from "@/lib/vault";

/** Fees, guards and roles. All fixed when the vault was created; nobody can change them. */
export function VaultTerms({ vault }: { vault: VaultSummary }) {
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
  const { fees, guards, asset } = vault;
  const cap = (value: bigint) =>
    value === 0n ? "No cap" : `${formatUnits(value, asset.decimals, 2)} ${asset.symbol}`;

  const rows: [string, ReactNode][] = [
    ["Entry fee", formatBps(fees.entryFeeBps)],
    ["Exit fee", formatBps(fees.exitFeeBps)],
    ["Management fee", `${formatBps(fees.managementFeeBps)} a year`],
    ["Fees go to", "the leader"],
    ["Leader", link(vault.leader)],
    ["Guardian", link(vault.guardian)],
    ["Largest trade", `${formatBps(guards.maxTradeBps)} of NAV`],
    ["Worst trade price", `${formatBps(guards.maxSlippageBps)} under Pragma`],
    ["Loss stop", `trading stops for good ${formatBps(guards.lossStopBps)} below the peak`],
    ["Minimum time between NAV snapshots", formatDuration(guards.minEpochInterval)],
    ["NAV must be proven every", formatDuration(guards.maxNavAge)],
    ["Escape hatch opens after a withdrawal waits", formatDuration(guards.escapeDelay)],
    ["Vault cap", cap(guards.vaultDepositCap)],
    ["Cap per depositor", cap(guards.depositorCap)],
    ["Tokens it may hold", `${vault.tokens.length}, amounts kept private`],
    ["Who can change these terms", "No one, they were fixed at creation"],
  ];

  return (
    <Card title="Terms" flush>
      <table className="w-full">
        <tbody className="divide-line divide-y">
          {rows.map(([label, value]) => (
            <tr key={label} className="hover:bg-paper transition-colors">
              <th scope="row" className="text-ink-2 px-4 py-2 text-left text-[13px] font-normal">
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
