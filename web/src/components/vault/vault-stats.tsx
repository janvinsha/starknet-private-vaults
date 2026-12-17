"use client";

import { useApp } from "@/components/providers";
import { Amount } from "@/components/ui";
import { useCheckpoints } from "@/hooks/use-vault";
import { contractUrl } from "@/lib/explorer";
import { formatBps, formatUnits, shortAddress } from "@/lib/format";
import { leaderStakeBps, metricsOf, wholeSharePrice } from "@/lib/metrics";
import type { VaultSummary } from "@/lib/vault";

/** Vault name, symbol, address and state. */
export function VaultTitle({ vault }: { vault: VaultSummary }) {
  const { config } = useApp();
  const state = vault.flags.escapeMode
    ? { text: "escape mode: in-kind redemption", tone: "text-red-700" }
    : vault.flags.tradingHalted
      ? { text: "trading halted by the loss stop", tone: "text-amber-700" }
      : vault.record.checkpoints === 0n
        ? { text: "waiting for its first proven NAV", tone: "text-ink-2" }
        : {
            text: vault.flags.navFresh ? "NAV proven and fresh" : "NAV overdue",
            tone: vault.flags.navFresh ? "text-accent-ink" : "text-amber-700",
          };
  return (
    <div>
      <h1 className="text-ink text-lg font-semibold tracking-tight">{vault.name}</h1>
      <p className="text-ink-2 mt-0.5 font-mono text-xs break-words">
        {vault.symbol} ·{" "}
        <a
          href={contractUrl(config.network, vault.address)}
          target="_blank"
          rel="noreferrer"
          className="hover:text-ink hover:underline"
        >
          {shortAddress(vault.address)}
        </a>{" "}
        · <span className={state.tone}>{state.text}</span>
      </p>
    </div>
  );
}

/** The figures a follower decides on, all from proven NAVs. */
export function VaultStats({ vault }: { vault: VaultSummary }) {
  const checkpoints = useCheckpoints();
  const m = metricsOf(vault.record, checkpoints.data ?? []);
  const latest = checkpoints.data?.at(-1);
  const { asset } = vault;
  const price = latest ? wholeSharePrice(latest, vault.shareDecimals) : null;
  const signed = (bps: number) => `${bps > 0 ? "+" : ""}${formatBps(bps)}`;

  return (
    <dl className="border-line bg-line grid grid-cols-2 gap-px overflow-hidden rounded-[3px] border sm:grid-cols-3 lg:grid-cols-6">
      <Figure
        label="Proven NAV"
        value={formatUnits(vault.totalAssets, asset.decimals, 2)}
        unit={asset.symbol}
      />
      <Figure
        label={`Price per ${vault.symbol}`}
        value={price === null ? null : formatUnits(price, asset.decimals)}
        unit={asset.symbol}
      />
      <Figure
        label="Return since first proof"
        value={m.returnBps === null ? null : signed(m.returnBps)}
        hint={m.annualizedBps === null ? undefined : `${signed(m.annualizedBps)} a year`}
      />
      <Figure
        label="Drawdown now"
        value={formatBps(m.drawdownBps)}
        hint={`Loss stop at ${formatBps(vault.guards.lossStopBps)}`}
      />
      <Figure label="Worst drawdown" value={formatBps(m.maxDrawdownBps)} />
      <Figure
        label="Leader's locked stake"
        value={formatBps(leaderStakeBps(vault))}
        hint={`Needs ${formatBps(vault.guards.minLeaderStakeBps)} to trade`}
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
  unit?: string;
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
