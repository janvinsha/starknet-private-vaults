import { describe, expect, it } from "vitest";

import { formatBps, formatUnits, parseUnits, shortAddress, toInputValue } from "@/lib/format";

describe("formatUnits", () => {
  it("formats whole and fractional parts with grouping", () => {
    expect(formatUnits(1_234_567_890_000n, 6)).toBe("1,234,567.89");
  });
  it("trims trailing zeros and caps the fraction", () => {
    expect(formatUnits(1_500_000n, 6)).toBe("1.5");
    expect(formatUnits(1_234_567n, 6, 2)).toBe("1.23");
    expect(formatUnits(0n, 18)).toBe("0");
  });
  it("handles negative values", () => {
    expect(formatUnits(-2_500_000n, 6)).toBe("-2.5");
  });
});

describe("parseUnits", () => {
  it("parses whole and decimal input", () => {
    expect(parseUnits("12", 6)).toBe(12_000_000n);
    expect(parseUnits("0.5", 6)).toBe(500_000n);
    expect(parseUnits(".25", 6)).toBe(250_000n);
    expect(parseUnits("3.", 6)).toBe(3_000_000n);
  });
  it("rejects invalid or over-precise input", () => {
    expect(parseUnits("", 6)).toBeNull();
    expect(parseUnits(".", 6)).toBeNull();
    expect(parseUnits("1e5", 6)).toBeNull();
    expect(parseUnits("-1", 6)).toBeNull();
    expect(parseUnits("1.0000001", 6)).toBeNull();
  });
  it("round-trips with toInputValue", () => {
    const value = 123_456_789_012_345_678_901n;
    expect(parseUnits(toInputValue(value, 18), 18)).toBe(value);
  });
});

describe("display helpers", () => {
  it("formats basis points as percent", () => {
    expect(formatBps(50)).toBe("0.5%");
    expect(formatBps(200)).toBe("2%");
  });
  it("shortens addresses", () => {
    expect(shortAddress(`0x${"a".repeat(64)}`)).toBe("0xaaaa…aaaa");
  });
});
