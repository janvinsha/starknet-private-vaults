import { describe, expect, it } from "vitest";
import {
  depositorStatement,
  makeDisclosure,
  parseDisclosure,
  verifyDisclosure,
} from "../src/disclosure.js";
import { expectedOutput, type NavReportInput } from "../src/nav.js";

const input: NavReportInput = {
  vault: 0xa017n,
  ownerPrivateKey: 0x5eedn,
  holdingsSalt: 0x77n,
  tokens: [
    { token: 0x1n, scale: 1_000_000n, price: 1_000_000n, vaultBalance: 600_000_000n },
    { token: 0x2n, scale: 10n ** 18n, price: 3_000_000_000n, vaultBalance: 0n },
  ],
  notes: [],
};
// The commitment the NAV report publishes for these holdings.
const onchain = expectedOutput(input, { epoch: 3n, snapshotHash: 9n })[5]!;

describe("holdings disclosure", () => {
  const holdings = [
    { token: 0x1n, amount: 600_000_000n },
    { token: 0x2n, amount: 0n },
  ];

  it("verifies against the report's commitment", () => {
    const d = parseDisclosure(JSON.stringify(makeDisclosure(0xa017n, 3n, holdings, 0x77n)));
    expect(verifyDisclosure(d, onchain)).toBe(true);
  });

  it("fails on a wrong amount or salt", () => {
    const wrong = makeDisclosure(0xa017n, 3n, [{ ...holdings[0]!, amount: 1n }, holdings[1]!], 0x77n);
    expect(verifyDisclosure(wrong, onchain)).toBe(false);
    expect(verifyDisclosure(makeDisclosure(0xa017n, 3n, holdings, 0x78n), onchain)).toBe(false);
  });

  it("rejects malformed input", () => {
    expect(() => parseDisclosure("{}")).toThrow();
    expect(() =>
      parseDisclosure(JSON.stringify({ vault: "0x1", epoch: "1", salt: "0x1", holdings: [] })),
    ).toThrow("no holdings");
  });
});

describe("depositor statement", () => {
  const checkpoints = [
    { epoch: 1n, timestamp: 100n, nav: 10_000_000_000n, totalSupply: 10_000_000_000_000n },
    { epoch: 2n, timestamp: 200n, nav: 11_000_000_000n, totalSupply: 10_000_000_000_000n },
  ];

  it("values shares at the latest proven NAV, after the exit fee", () => {
    const s = depositorStatement(1_000_000_000_000n, checkpoints, 50, 9);
    expect(s.value).toBeLessThan(1_100_000_000n);
    expect(s.value).toBeGreaterThan(1_094_000_000n);
    expect(s.history).toHaveLength(2);
    // 10% NAV growth; the virtual shares in the price can round it down by one basis point.
    expect(s.returnBps >= 999n && s.returnBps <= 1_000n).toBe(true);
  });

  it("needs a proven NAV", () => {
    expect(() => depositorStatement(1n, [], 0, 9)).toThrow("no proven NAV");
  });
});
