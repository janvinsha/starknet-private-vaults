"use client";

import { Card, Stat } from "@/components/ui";
import { usePosition } from "@/hooks/use-vault";
import { formatBps, formatUnits } from "@/lib/format";
import type { VaultOverview } from "@/lib/vault-client";
import { sharePrice, sharesValue } from "@/lib/vault-math";

export function VaultStats({ vault }: { vault: VaultOverview }) {
  const position = usePosition();
  const { asset } = vault;
  const price = sharePrice(vault.totalAssets, vault.totalSupply, vault.shareDecimals);
  const shares = position.data?.shares;

  return (
    <Card
      title={vault.name}
      actions={
        vault.paused ? <span className="text-xs font-medium text-amber-700">Deposits paused</span> : null
      }
    >
      <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
        <Stat
          label="Vault value"
          value={`${formatUnits(vault.totalAssets, asset.decimals, 2)} ${asset.symbol}`}
        />
        <Stat
          label="Share price"
          value={price === null ? "—" : `${formatUnits(price, asset.decimals)} ${asset.symbol}`}
          hint={price === null ? "Set by the first deposit" : `per ${vault.symbol}`}
        />
        <Stat
          label="Your shares"
          value={shares === undefined ? "—" : formatUnits(shares, vault.shareDecimals)}
          hint={vault.symbol}
        />
        <Stat
          label="Your value"
          value={
            shares === undefined
              ? "—"
              : `${formatUnits(sharesValue(shares, vault.totalAssets, vault.totalSupply), asset.decimals, 2)} ${asset.symbol}`
          }
        />
      </dl>
      <p className="mt-5 text-xs text-slate-500">
        Fees: {formatBps(vault.fees.entryFeeBps)} entry, {formatBps(vault.fees.exitFeeBps)} exit,{" "}
        {formatBps(vault.fees.managementFeeBps)} a year management. Trades must stay within{" "}
        {formatBps(vault.maxSlippageBps)} of the oracle price.
      </p>
    </Card>
  );
}
