"use client";

import { useState } from "react";

import { useApp } from "@/components/providers";
import { Card, Notice } from "@/components/ui";
import { useCheckpoints } from "@/hooks/use-vault";
import { layoutLine, pathOf } from "@/lib/chart";
import { describeError } from "@/lib/errors";
import { blockUrl } from "@/lib/explorer";
import { formatUnits, shortAddress } from "@/lib/format";
import { parseDisclosure, verifyDisclosure, type HoldingsDisclosure } from "@/lib/guardian";
import { wholeSharePrice } from "@/lib/metrics";
import { tokenInfo, type Checkpoint, type TokenInfo, type VaultSummary } from "@/lib/vault";

const W = 640;
const H = 180;
const PAD = 12;

const dateOf = (t: bigint) =>
  new Date(Number(t) * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** Share price at each proven NAV, and the checkpoints behind it. */
export function NavHistory({ vault }: { vault: VaultSummary }) {
  const { config } = useApp();
  const checkpoints = useCheckpoints();
  const { asset } = vault;

  if (checkpoints.isError)
    return <Notice tone="error">Could not read the NAV history: {describeError(checkpoints.error)}</Notice>;
  const list = checkpoints.data ?? [];
  const prices = list.map((c) => ({ time: c.timestamp, value: wholeSharePrice(c, vault.shareDecimals) }));
  const points = layoutLine(prices, W, H, PAD);

  return (
    <Card title="Proven performance" flush>
      {list.length === 0 ? (
        <p className="text-ink-2 p-4 text-[13px]">
          {checkpoints.isPending
            ? "Reading proven NAVs…"
            : "No NAV has been proven yet. The first point appears once a NAV lands with its STARK proof."}
        </p>
      ) : (
        <>
          <div className="px-4 pt-4">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="h-44 w-full"
              role="img"
              aria-label={`Share price over ${list.length} proven NAVs`}
            >
              <line x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} className="stroke-line" strokeWidth="1" />
              <defs>
                <linearGradient id="nav-fill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-veil)" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="var(--color-veil)" stopOpacity="0" />
                </linearGradient>
              </defs>
              {points.length > 1 && (
                <path
                  d={`${pathOf(points)} L ${points.at(-1)!.x} ${H - PAD} L ${points[0]!.x} ${H - PAD} Z`}
                  fill="url(#nav-fill)"
                  className="animate-word-in"
                  style={{ animationDelay: "500ms" }}
                />
              )}
              <path
                d={pathOf(points)}
                fill="none"
                className="stroke-veil animate-draw"
                pathLength={1}
                strokeDasharray="1"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
              {points.map((p, i) => (
                <circle
                  key={i}
                  cx={p.x}
                  cy={p.y}
                  r="3.5"
                  className="fill-surface stroke-veil animate-pop-in"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  style={{ animationDelay: `${300 + i * 60}ms` }}
                />
              ))}
            </svg>
            <p className="text-muted mt-1 text-xs">
              Price of one {vault.symbol} in {asset.symbol} at each proven NAV. Every point carries a STARK
              proof of what the vault&apos;s notes held.
            </p>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[13px]">
              <thead className="text-ink-2 border-line border-y text-xs">
                <tr>
                  <th className="px-4 py-2 font-medium">Epoch</th>
                  <th className="px-4 py-2 font-medium">Taken</th>
                  <th className="px-4 py-2 text-right font-medium">NAV</th>
                  <th className="px-4 py-2 text-right font-medium">Price</th>
                  <th className="px-4 py-2 font-medium">Proof block</th>
                  <th className="px-4 py-2 font-medium">Holdings commitment</th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {[...list].reverse().map((c) => (
                  <tr
                    key={c.epoch.toString()}
                    className="border-line hover:bg-paper border-b transition-colors last:border-0"
                  >
                    <td className="px-4 py-2">{c.epoch.toString()}</td>
                    <td className="px-4 py-2 font-sans">{dateOf(c.timestamp)}</td>
                    <td className="px-4 py-2 text-right">{formatUnits(c.nav, asset.decimals, 2)}</td>
                    <td className="px-4 py-2 text-right">
                      {formatUnits(wholeSharePrice(c, vault.shareDecimals), asset.decimals)}
                    </td>
                    <td className="px-4 py-2">
                      <a
                        className="hover:underline"
                        target="_blank"
                        rel="noreferrer"
                        href={blockUrl(config.network, c.proofBlock)}
                      >
                        {c.proofBlock.toString()}
                      </a>
                    </td>
                    <td className="px-4 py-2">{shortAddress(c.holdingsCommitment)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <DisclosureCheck vault={vault} checkpoints={list} />
        </>
      )}
    </Card>
  );
}

type CheckResult =
  | { ok: true; epoch: bigint; holdings: { token: TokenInfo | null; address: string; amount: bigint }[] }
  | { ok: false; message: string };

/**
 * For an auditor or depositor the leader shared a holdings disclosure with: checks it against the
 * commitment in the proven NAV on chain, and shows what the vault held at that epoch. Nothing is
 * sent anywhere; the check runs in the browser.
 */
function DisclosureCheck({ vault, checkpoints }: { vault: VaultSummary; checkpoints: Checkpoint[] }) {
  const { provider } = useApp();
  const [result, setResult] = useState<CheckResult | null>(null);

  async function check(file: File) {
    setResult(null);
    let d: HoldingsDisclosure;
    try {
      d = parseDisclosure(await file.text());
    } catch (cause) {
      return setResult({
        ok: false,
        message: cause instanceof Error ? cause.message : "Could not read the file.",
      });
    }
    if (BigInt(d.vault) !== BigInt(vault.address))
      return setResult({ ok: false, message: "This disclosure is for another vault." });
    const epoch = BigInt(d.epoch);
    const checkpoint = checkpoints.find((c) => c.epoch === epoch);
    if (!checkpoint) return setResult({ ok: false, message: `Epoch ${epoch} has no proven NAV yet.` });
    if (!verifyDisclosure(d, BigInt(checkpoint.holdingsCommitment)))
      return setResult({
        ok: false,
        message: `These amounts do not match the commitment in epoch ${epoch}'s proven NAV.`,
      });
    const holdings = await Promise.all(
      d.holdings.map(async (h) => ({
        address: h.token,
        amount: BigInt(h.amount),
        token: await tokenInfo(provider, h.token).catch(() => null),
      })),
    );
    setResult({ ok: true, epoch, holdings });
  }

  return (
    <div className="border-line space-y-2 border-t px-4 py-3">
      <p className="text-ink-2 text-[13px]">
        Got a holdings disclosure from the leader? Check it against the proven NAV.
      </p>
      <input
        type="file"
        accept="application/json,.json"
        className="text-ink-2 border-ink/15 bg-paper w-fit max-w-full rounded-xl border px-3 py-2 text-sm"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void check(file);
        }}
      />
      {result && !result.ok && <Notice tone="error">{result.message}</Notice>}
      {result?.ok && (
        <Notice tone="success">
          Matches epoch {result.epoch.toString()}&apos;s proven NAV. The vault held{" "}
          {result.holdings
            .map((h) =>
              h.token
                ? `${formatUnits(h.amount, h.token.decimals)} ${h.token.symbol}`
                : `${h.amount.toString()} of ${shortAddress(h.address)}`,
            )
            .join(", ")}
          .
        </Notice>
      )}
    </div>
  );
}
