import { describe, expect, it } from "vitest";

import { FeltReader, decodeShortString, encodeShortString, encodeText, parseAddress, u256 } from "./felt";

describe("felt encoding", () => {
  it("round-trips a ByteArray longer than one word", () => {
    const text = "Veilfund Private Index Vault, season one";
    expect(new FeltReader(encodeText(text)).text()).toBe(text);
  });

  it("splits a u256 low first", () => {
    const value = (5n << 128n) + 7n;
    expect(u256(value).map(BigInt)).toEqual([7n, 5n]);
    expect(new FeltReader(u256(value)).u256()).toBe(value);
  });

  it("reads arrays", () => {
    expect(new FeltReader(["0x2", "0xa", "0xb"]).array((r) => r.felt())).toEqual([10n, 11n]);
  });

  it("encodes short strings like Pragma pairs", () => {
    expect(encodeShortString("ETH/USD")).toBe(0x4554482f555344n);
    expect(decodeShortString("0x4554482f555344")).toBe("ETH/USD");
    expect(() => encodeShortString("x".repeat(32))).toThrow();
  });

  it("throws on a short response", () => {
    expect(() => new FeltReader(["0x1"]).u256()).toThrow("response too short");
  });

  it("parses typed addresses", () => {
    expect(parseAddress(" 0xABC ")).toBe("0x" + "abc".padStart(64, "0"));
    for (const bad of ["", "0x0", "abc", "0x" + "f".repeat(64), "0x12g"])
      expect(parseAddress(bad)).toBeNull();
  });
});
