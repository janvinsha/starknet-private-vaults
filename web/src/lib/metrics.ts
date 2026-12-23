import type { Checkpoint, TrackRecord, VaultSummary } from "./vault";

/**
 * Performance from proven data only: the vault's NAV checkpoints, each accepted with a STARK proof
 * of what its notes held. Nothing here reveals holdings or trades.
 */

export const WAD = 10n ** 18n;
/** `constants::VIRTUAL_SHARES`, from the vault's decimals offset of 3. */
export const VIRTUAL_SHARES = 1_000n;
const BPS = 10_000n;
const YEAR = 365n * 24n * 3600n;
const BPS_OF = (to: bigint, from: bigint) => (from === 0n ? 0 : Number(((to - from) * BPS) / from));

/** Same as the vault's `math::shares_to_assets`. */
export function sharesToAssets(shares: bigint, nav: bigint, supply: bigint): bigint {
  return (shares * (nav + 1n)) / (supply + VIRTUAL_SHARES);
}

/** Value of one whole share at a checkpoint, in base-asset units. */
export function wholeSharePrice(c: Pick<Checkpoint, "nav" | "totalSupply">, shareDecimals: number): bigint {
  return sharesToAssets(10n ** BigInt(shareDecimals), c.nav, c.totalSupply);
}

export type Point = { epoch: bigint; timestamp: bigint; sharePriceWad: bigint };

export type Metrics = {
  /** Proven checkpoints. */
  checkpoints: number;
  /** Change in share price since the first proven NAV, in bps. Null before two checkpoints. */
  returnBps: number | null;
  /** Same, scaled to a year, when the record spans at least 30 days. */
  annualizedBps: number | null;
  drawdownBps: number;
  maxDrawdownBps: number;
  /** Seconds the record covers. */
  spanSeconds: bigint;
  /** When the latest proven NAV was taken, or null. */
  lastProvenAt: bigint | null;
};

export function sharePriceSeries(checkpoints: Checkpoint[]): Point[] {
  return checkpoints.map((c) => ({ epoch: c.epoch, timestamp: c.timestamp, sharePriceWad: c.sharePriceWad }));
}

export function metricsOf(record: TrackRecord, checkpoints: Checkpoint[]): Metrics {
  const first = checkpoints[0];
  const last = checkpoints[checkpoints.length - 1];
  const span = first && last ? last.timestamp - first.timestamp : 0n;
  const returnBps =
    record.checkpoints >= 2n ? BPS_OF(record.latestSharePriceWad, record.firstSharePriceWad) : null;
  const annualizedBps =
    returnBps !== null && span >= 30n * 24n * 3600n
      ? Math.round((returnBps * Number(YEAR)) / Number(span))
      : null;
  return {
    checkpoints: Number(record.checkpoints),
    returnBps,
    annualizedBps,
    drawdownBps: record.drawdownBps,
    maxDrawdownBps: record.maxDrawdownBps,
    spanSeconds: span,
    lastProvenAt: last ? last.timestamp : null,
  };
}

/** Return of the latest checkpoint over the one before it, in bps, or null. */
export function lastEpochReturnBps(checkpoints: Checkpoint[]): number | null {
  if (checkpoints.length < 2) return null;
  return BPS_OF(
    checkpoints[checkpoints.length - 1]!.sharePriceWad,
    checkpoints[checkpoints.length - 2]!.sharePriceWad,
  );
}

/** The leader's locked stake as a share of all shares, in bps. */
export function leaderStakeBps(summary: Pick<VaultSummary, "leaderLockedShares" | "totalSupply">): number {
  if (summary.totalSupply === 0n) return 0;
  return Number((summary.leaderLockedShares * BPS) / summary.totalSupply);
}

// ---- Explorer ----

export type ExplorerRow = { summary: VaultSummary; metrics: Metrics };

export type SortKey = "size" | "return" | "drawdown" | "stake" | "fees" | "newest";
export type Filter = { query: string; provenOnly: boolean; hideHalted: boolean; leader: string | null };

const totalFeeBps = (s: VaultSummary) => s.fees.entryFeeBps + s.fees.exitFeeBps + s.fees.managementFeeBps;

/** Filters and orders vaults for the explorer. `rows` arrive in creation order. */
export function exploreVaults(rows: ExplorerRow[], filter: Filter, sort: SortKey): ExplorerRow[] {
  const query = filter.query.trim().toLowerCase();
  const indexed = rows.map((row, index) => ({ row, index }));
  const kept = indexed.filter(({ row: { summary: s, metrics: m } }) => {
    if (filter.provenOnly && m.checkpoints === 0) return false;
    if (filter.hideHalted && (s.flags.tradingHalted || s.flags.escapeMode)) return false;
    if (filter.leader && BigInt(s.leader) !== BigInt(filter.leader)) return false;
    if (!query) return true;
    return [s.name, s.symbol, s.asset.symbol, s.address, s.leader].some((t) =>
      t.toLowerCase().includes(query),
    );
  });
  const nullLast = (v: number | null) => (v === null ? -Infinity : v);
  const compare: Record<SortKey, (a: (typeof kept)[number], b: (typeof kept)[number]) => number> = {
    size: (a, b) =>
      a.row.summary.totalAssets === b.row.summary.totalAssets
        ? 0
        : a.row.summary.totalAssets > b.row.summary.totalAssets
          ? -1
          : 1,
    return: (a, b) => nullLast(b.row.metrics.returnBps) - nullLast(a.row.metrics.returnBps),
    drawdown: (a, b) => a.row.metrics.maxDrawdownBps - b.row.metrics.maxDrawdownBps,
    stake: (a, b) => leaderStakeBps(b.row.summary) - leaderStakeBps(a.row.summary),
    fees: (a, b) => totalFeeBps(a.row.summary) - totalFeeBps(b.row.summary),
    newest: (a, b) => b.index - a.index,
  };
  return kept.sort((a, b) => compare[sort](a, b) || b.index - a.index).map(({ row }) => row);
}

// ---- Depositor statement ----

export type Statement = {
  shares: bigint;
  /** What the shares redeem for at the latest proven NAV, after the exit fee. */
  value: bigint;
  /** Value of the same shares at each proven checkpoint. */
  history: { epoch: bigint; timestamp: bigint; value: bigint }[];
  /** Share price change from the first checkpoint, in bps. */
  returnBps: number;
};

/** A statement for any share balance, from public proven data only. */
export function depositorStatement(
  shares: bigint,
  checkpoints: Checkpoint[],
  exitFeeBps: number,
): Statement | null {
  if (checkpoints.length === 0) return null;
  const valueAt = (c: Checkpoint, n: bigint) => sharesToAssets(n, c.nav, c.totalSupply);
  const fee = (shares * BigInt(exitFeeBps) + BPS - 1n) / BPS;
  const latest = checkpoints[checkpoints.length - 1]!;
  return {
    shares,
    value: valueAt(latest, shares - fee),
    history: checkpoints.map((c) => ({ epoch: c.epoch, timestamp: c.timestamp, value: valueAt(c, shares) })),
    returnBps: BPS_OF(latest.sharePriceWad, checkpoints[0]!.sharePriceWad),
  };
}
