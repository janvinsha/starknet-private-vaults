import { describe, expect, it } from "vitest";

import { sharePrice, sharesValue, weightBps, withSlippage } from "@/lib/vault-math";

describe("sharePrice", () => {
  it("is null before the first deposit", () => {
    expect(sharePrice(0n, 0n, 9)).toBeNull();
  });
  it("prices one whole share in asset units", () => {
    // 1,000 USDC (6 decimals) backing 1,000 shares (9 decimals): 1 USDC per share.
    expect(sharePrice(1_000_000_000n, 1_000_000_000_000n, 9)).toBe(1_000_000n);
  });
});

describe("sharesValue", () => {
  it("values a holder's shares at NAV", () => {
    expect(sharesValue(250n, 2_000n, 1_000n)).toBe(500n);
    expect(sharesValue(10n, 0n, 0n)).toBe(0n);
  });
});

describe("withSlippage", () => {
  it("rounds the minimum down", () => {
    expect(withSlippage(10_000n, 100)).toBe(9_900n);
    expect(withSlippage(999n, 50)).toBe(994n);
  });
  it("rejects tolerances outside 0 to 10,000 bps", () => {
    expect(() => withSlippage(1n, -1)).toThrow(RangeError);
    expect(() => withSlippage(1n, 10_001)).toThrow(RangeError);
  });
});

describe("weightBps", () => {
  it("returns a holding's share of NAV", () => {
    expect(weightBps(250n, 1_000n)).toBe(2_500);
    expect(weightBps(1n, 0n)).toBe(0);
  });
});
