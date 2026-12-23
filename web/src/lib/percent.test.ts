import { describe, expect, it } from "vitest";

import { percentToBps } from "@/lib/percent";

describe("percentToBps", () => {
  it("reads whole and fractional percentages", () => {
    expect(percentToBps("2")).toBe(200);
    expect(percentToBps("0.5")).toBe(50);
    expect(percentToBps(".25")).toBe(25);
    expect(percentToBps(" 1.5% ")).toBe(150);
    expect(percentToBps("0")).toBe(0);
  });

  it("rejects anything finer than a basis point or not a number", () => {
    expect(percentToBps("0.125")).toBeNull();
    expect(percentToBps("-1")).toBeNull();
    expect(percentToBps("abc")).toBeNull();
    expect(percentToBps("")).toBeNull();
  });
});
