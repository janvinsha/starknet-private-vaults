import { describe, expect, it } from "vitest";

import { formatDuration, withSlippage } from "@/lib/vault-math";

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

describe("formatDuration", () => {
  it("uses the largest whole unit", () => {
    expect(formatDuration(259_200n)).toBe("3 days");
    expect(formatDuration(3_600n)).toBe("1 hour");
    expect(formatDuration(150n)).toBe("2 minutes");
    expect(formatDuration(1n)).toBe("1 second");
  });
});
