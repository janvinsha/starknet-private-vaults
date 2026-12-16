"use client";

import { useApp } from "@/components/providers";
import { Amount, Card } from "@/components/ui";
import type { PrivateOverview } from "@/hooks/use-private-vault";
import { CONTRACT_KEYS, CONTRACT_LABELS, DEPLOYMENT } from "@/lib/deployment";
import { contractUrl } from "@/lib/explorer";
import { formatBps, formatUnits, shortAddress } from "@/lib/format";
import { returnBps } from "@/lib/private-vault-client";

export function timeAgo(seconds: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - seconds);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86_400) return `${Math.floor(diff / 3600)} h ago`;
  return `${Math.floor(diff / 86_400)} d ago`;
}

function Stat({ label, children, note }: { label: string; children: React.ReactNode; note?: string }) {
  return (
    <div className="border-line bg-surface rounded-[3px] border p-4">
      <dt className="text-muted text-xs">{label}</dt>
      <dd className="text-ink mt-1 text-lg font-semibold">{children}</dd>
      {note && <p className="text-muted mt-0.5 text-xs">{note}</p>}
    </div>
  );
}

export function VaultHeading({ vault }: { vault: PrivateOverview }) {
  const { config } = useApp();
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-ink text-xl font-semibold">{vault.name}</h1>
        <p className="text-ink-2 mt-1 max-w-2xl text-sm">
          Deposit {vault.asset.symbol} and follow a leader&apos;s trades. The trades and holdings stay private
          in the Starknet privacy pool. Everyone sees only the vault&apos;s value, proven on chain at each
          checkpoint.
        </p>
      </div>
      <div className="flex gap-2 text-[11px]">
        <span className="border-line-strong text-ink-2 rounded-[3px] border px-1.5 py-0.5 capitalize">
          Starknet {config.network}
        </span>
        {vault.testProofs && (
          <span className="rounded-[3px] border border-amber-600 px-1.5 py-0.5 text-amber-900">
            Test pool and test proofs
          </span>
        )}
      </div>
    </div>
  );
}

export function VaultNumbers({ vault }: { vault: PrivateOverview }) {
  const { asset, latest } = vault;
  const proofAge = latest ? timeAgo(Number(latest.timestamp)) : "none yet";
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Vault value (last proof)">
        <Amount value={formatUnits(vault.totalAssets, asset.decimals)} unit={asset.symbol} />
      </Stat>
      <Stat label="Value per share">
        {vault.sharePrice === null ? (
          "–"
        ) : (
          <Amount value={formatUnits(vault.sharePrice, asset.decimals, 6)} unit={asset.symbol} />
        )}
      </Stat>
      <Stat label="Shares issued">
        <Amount value={formatUnits(vault.totalSupply, vault.shareDecimals)} />
      </Stat>
      <Stat
        label="Last NAV proof"
        note={
          vault.flags.navFresh ? "Fresh: deposits and payouts are open" : "Too old: waiting for a new proof"
        }
      >
        {proofAge}
      </Stat>
    </dl>
  );
}

export function TrackRecord({ vault }: { vault: PrivateOverview }) {
  const { asset, record, checkpoints } = vault;
  return (
    <Card title="Proven track record" flush>
      <dl className="grid grid-cols-3 gap-4 p-4 text-sm">
        <div>
          <dt className="text-muted text-xs">Return since start</dt>
          <dd className="mt-1 font-semibold">
            {formatBps(returnBps(record.firstSharePriceWad, record.latestSharePriceWad))}
          </dd>
        </div>
        <div>
          <dt className="text-muted text-xs">Max drawdown</dt>
          <dd className="mt-1 font-semibold">{formatBps(record.maxDrawdownBps)}</dd>
        </div>
        <div>
          <dt className="text-muted text-xs">Checkpoints proven</dt>
          <dd className="mt-1 font-semibold">{record.checkpoints.toString()}</dd>
        </div>
      </dl>
      <table className="w-full text-sm">
        <thead className="text-muted border-line border-t text-left text-xs">
          <tr>
            <th className="px-4 py-2 font-medium">Epoch</th>
            <th className="px-4 py-2 font-medium">Snapshot</th>
            <th className="px-4 py-2 text-right font-medium">Proven value</th>
          </tr>
        </thead>
        <tbody>
          {checkpoints.length === 0 && (
            <tr className="border-line border-t">
              <td className="text-muted px-4 py-3" colSpan={3}>
                No checkpoint yet.
              </td>
            </tr>
          )}
          {[...checkpoints].reverse().map((cp) => (
            <tr key={cp.epoch.toString()} className="border-line border-t">
              <td className="px-4 py-2 font-mono">{cp.epoch.toString()}</td>
              <td className="px-4 py-2">{new Date(Number(cp.timestamp) * 1000).toLocaleString()}</td>
              <td className="px-4 py-2 text-right">
                <Amount value={formatUnits(cp.nav, asset.decimals)} unit={asset.symbol} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-muted border-line border-t px-4 py-3 text-xs">
        Each value is accepted only with a proof that matches an on-chain snapshot of the vault. The holdings
        behind it are not published.
      </p>
    </Card>
  );
}

export function Contracts() {
  const { config } = useApp();
  return (
    <Card title="Contracts on Starknet Sepolia" flush>
      <ul className="text-sm">
        {CONTRACT_KEYS.map((key) => (
          <li
            key={key}
            className="border-line flex items-center justify-between gap-3 border-b px-4 py-2 last:border-b-0"
          >
            <span className="text-ink-2">{CONTRACT_LABELS[key]}</span>
            <a
              className="text-accent hover:text-accent-ink font-mono text-xs"
              href={contractUrl(config.network, DEPLOYMENT.contracts[key])}
              target="_blank"
              rel="noreferrer"
            >
              {shortAddress(DEPLOYMENT.contracts[key])}
            </a>
          </li>
        ))}
      </ul>
    </Card>
  );
}
