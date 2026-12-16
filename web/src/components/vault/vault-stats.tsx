"use client";

import { useApp } from "@/components/providers";
import { Amount } from "@/components/ui";
import { usePosition } from "@/hooks/use-vault";
import { contractUrl } from "@/lib/explorer";
import { formatUnits, shortAddress } from "@/lib/format";
import type { VaultOverview } from "@/lib/vault-client";
import { sharePrice, sharesValue } from "@/lib/vault-math";

/** Vault name with its symbol, address and status underneath. */
export function VaultTitle({ vault }: { vault: VaultOverview }) {
  const { config } = useApp();
  return (
    <div>
      <h1 className="text-ink text-lg font-semibold tracking-tight">{vault.name}</h1>
      <p className="text-ink-2 mt-0.5 font-mono text-xs break-words">
        {vault.symbol} ·{" "}
        <a
          href={contractUrl(config.network, config.vaultAddress)}
          target="_blank"
          rel="noreferrer"
          className="hover:text-ink hover:underline"
        >
          {shortAddress(config.vaultAddress)}
        </a>{" "}
        · {vault.paused ? <span className="text-amber-700">deposits paused</span> : "open"}
      </p>
    </div>
  );
}

/** Key figures for the vault and the connected wallet's position. */
export function VaultStats({ vault }: { vault: VaultOverview }) {
  const position = usePosition();
  const { asset } = vault;
  const price = sharePrice(vault.totalAssets, vault.totalSupply, vault.shareDecimals);
  const shares = position.data?.shares;

  return (
    <dl className="border-line bg-line grid grid-cols-2 gap-px overflow-hidden rounded-[3px] border sm:grid-cols-4">
      <Figure
        label="Vault value"
        value={formatUnits(vault.totalAssets, asset.decimals, 2)}
        unit={asset.symbol}
      />
      <Figure
        label={`Share price, per ${vault.symbol}`}
        value={price === null ? null : formatUnits(price, asset.decimals)}
        unit={asset.symbol}
        hint={price === null ? "Set by the first deposit" : undefined}
      />
      <Figure
        label="Your shares"
        value={shares === undefined ? null : formatUnits(shares, vault.shareDecimals)}
        unit={vault.symbol}
      />
      <Figure
        label="Your value"
        value={
          shares === undefined
            ? null
            : formatUnits(sharesValue(shares, vault.totalAssets, vault.totalSupply), asset.decimals, 2)
        }
        unit={asset.symbol}
      />
    </dl>
  );
}

function Figure({
  label,
  value,
  unit,
  hint,
}: {
  label: string;
  value: string | null;
  unit: string;
  hint?: string;
}) {
  return (
    <div className="bg-surface min-w-0 px-4 py-3">
      <dt className="text-ink-2 text-xs">{label}</dt>
      <dd className="text-ink mt-1 text-base break-words sm:text-lg">
        {value === null ? (
          <span className="text-muted font-mono">—</span>
        ) : (
          <Amount value={value} unit={unit} />
        )}
      </dd>
      {hint && <dd className="text-muted text-xs">{hint}</dd>}
    </div>
  );
}
