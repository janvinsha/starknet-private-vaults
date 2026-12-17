"use client";

import { useApp } from "@/components/providers";
import { Card, Notice } from "@/components/ui";
import { useCheckpoints } from "@/hooks/use-vault";
import { layoutLine, pathOf } from "@/lib/chart";
import { describeError } from "@/lib/errors";
import { blockUrl } from "@/lib/explorer";
import { formatUnits, shortAddress } from "@/lib/format";
import { wholeSharePrice } from "@/lib/metrics";
import type { VaultSummary } from "@/lib/vault";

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
            : "No NAV has been proven yet. The first point appears once the guardian submits a NAV with its STARK proof."}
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
              <path
                d={pathOf(points)}
                fill="none"
                className="stroke-accent"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
              {points.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r="3" className="fill-accent" />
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
                  <tr key={c.epoch.toString()} className="border-line border-b last:border-0">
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
        </>
      )}
    </Card>
  );
}
