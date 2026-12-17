import { describe, expect, it } from "vitest";

import {
  depositorStatement,
  exploreVaults,
  lastEpochReturnBps,
  leaderStakeBps,
  metricsOf,
  sharesToAssets,
  wholeSharePrice,
  type ExplorerRow,
} from "./metrics";
import type { Checkpoint, TrackRecord, VaultSummary } from "./vault";

const DAY = 86_400n;
const WAD = 10n ** 18n;

const cp = (epoch: bigint, days: bigint, nav: bigint, supply: bigint): Checkpoint => ({
  epoch,
  timestamp: 1_000_000n + days * DAY,
  nav,
  totalSupply: supply,
  sharePriceWad: ((nav + 1n) * WAD) / (supply + 1_000n),
  holdingsCommitment: "0x1",
  proofBlock: 1n,
});

const record = (first: bigint, latest: bigint, n: bigint, dd = 0, maxDd = 0): TrackRecord => ({
  checkpoints: n,
  firstSharePriceWad: first,
  latestSharePriceWad: latest,
  highWaterMarkWad: latest,
  drawdownBps: dd,
  maxDrawdownBps: maxDd,
});

describe("share pricing", () => {
  it("prices like the vault, virtual shares included", () => {
    expect(sharesToAssets(1_000n, 0n, 0n)).toBe(1n);
    expect(wholeSharePrice({ nav: 1_000_000n, totalSupply: 1_000_000_000n }, 9)).toBe(1_000_000n);
  });
});

describe("metrics", () => {
  const checkpoints = [
    cp(1n, 0n, 1_000_000_000n, 1_000_000_000_000n),
    cp(2n, 73n, 1_100_000_000n, 1_000_000_000_000n),
  ];
  const r = record(checkpoints[0]!.sharePriceWad, checkpoints[1]!.sharePriceWad, 2n, 0, 300);

  it("measures return, drawdown and span from proven checkpoints", () => {
    const m = metricsOf(r, checkpoints);
    // NAV up 10%; the vault's virtual share and asset round the price change down a hair.
    expect(m.returnBps).toBe(999);
    expect(m.annualizedBps).toBe(4_995);
    expect(m.maxDrawdownBps).toBe(300);
    expect(m.spanSeconds).toBe(73n * DAY);
    expect(lastEpochReturnBps(checkpoints)).toBe(999);
  });

  it("claims nothing without enough history", () => {
    const m = metricsOf(record(0n, 0n, 0n), []);
    expect(m.returnBps).toBeNull();
    expect(m.annualizedBps).toBeNull();
    expect(m.lastProvenAt).toBeNull();
    expect(
      metricsOf(r, [checkpoints[0]!, cp(2n, 10n, 1_100_000_000n, 1_000_000_000_000n)]).annualizedBps,
    ).toBeNull();
  });

  it("writes a depositor statement from proven NAVs only", () => {
    const s = depositorStatement(100_000_000_000n, checkpoints, 50)!;
    expect(s.history.map((h) => h.value)).toEqual([100_000_000n, 109_999_999n]);
    expect(s.value).toBe(sharesToAssets(100_000_000_000n - 500_000_000n, 1_100_000_000n, 1_000_000_000_000n));
    expect(s.returnBps).toBe(999);
    expect(depositorStatement(1n, [], 0)).toBeNull();
  });
});

const summary = (over: Partial<VaultSummary> & { name: string }): VaultSummary =>
  ({
    address: "0x" + over.name.length.toString(16),
    symbol: "v",
    shareDecimals: 9,
    asset: { address: "0x1", symbol: "USDC", decimals: 6 },
    leader: "0xaa",
    guardian: "0xbb",
    fees: { entryFeeBps: 0, exitFeeBps: 0, managementFeeBps: 0 },
    totalAssets: 0n,
    totalSupply: 0n,
    leaderLockedShares: 0n,
    flags: { navFresh: true, tradingAllowed: true, tradingHalted: false, escapeMode: false },
    ...over,
  }) as VaultSummary;

const row = (s: VaultSummary, returnBps: number | null, checkpoints = 2, maxDd = 0): ExplorerRow => ({
  summary: s,
  metrics: {
    checkpoints,
    returnBps,
    annualizedBps: null,
    drawdownBps: 0,
    maxDrawdownBps: maxDd,
    spanSeconds: 0n,
    lastProvenAt: null,
  },
});

describe("explorer", () => {
  const rows = [
    row(summary({ name: "Alpha", totalAssets: 10n, leader: "0xcc" }), 500, 3, 900),
    row(
      summary({
        name: "Beta",
        totalAssets: 30n,
        fees: { entryFeeBps: 100, exitFeeBps: 0, managementFeeBps: 0 },
      }),
      1_200,
      3,
      100,
    ),
    row(
      summary({
        name: "Gamma",
        flags: { navFresh: false, tradingAllowed: false, tradingHalted: true, escapeMode: false },
      }),
      null,
      0,
    ),
  ];
  const all = { query: "", provenOnly: false, hideHalted: false, leader: null };
  const names = (r: ExplorerRow[]) => r.map((x) => x.summary.name);

  it("sorts by each measure", () => {
    expect(names(exploreVaults(rows, all, "size"))).toEqual(["Beta", "Alpha", "Gamma"]);
    expect(names(exploreVaults(rows, all, "return"))).toEqual(["Beta", "Alpha", "Gamma"]);
    expect(names(exploreVaults(rows, all, "drawdown"))).toEqual(["Gamma", "Beta", "Alpha"]);
    expect(names(exploreVaults(rows, all, "fees"))).toEqual(["Gamma", "Alpha", "Beta"]);
    expect(names(exploreVaults(rows, all, "newest"))).toEqual(["Gamma", "Beta", "Alpha"]);
  });

  it("filters", () => {
    expect(names(exploreVaults(rows, { ...all, provenOnly: true }, "newest"))).toEqual(["Beta", "Alpha"]);
    expect(names(exploreVaults(rows, { ...all, hideHalted: true }, "newest"))).toEqual(["Beta", "Alpha"]);
    expect(names(exploreVaults(rows, { ...all, query: "alp" }, "newest"))).toEqual(["Alpha"]);
    expect(names(exploreVaults(rows, { ...all, leader: "0xCC" }, "newest"))).toEqual(["Alpha"]);
  });

  it("measures the leader's stake", () => {
    expect(leaderStakeBps({ leaderLockedShares: 5n, totalSupply: 100n })).toBe(500);
    expect(leaderStakeBps({ leaderLockedShares: 0n, totalSupply: 0n })).toBe(0);
  });
});
