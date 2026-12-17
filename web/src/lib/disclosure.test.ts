import { describe, expect, it } from "vitest";

import { checkDisclosure, holdingsCommitment, parseDisclosure } from "./disclosure";
import type { Checkpoint } from "./vault";

// From tests/test_strk20_vectors.cairo: 850 USDC and 0.5 WETH, salt 0x5.
const HOLDINGS = [
  { token: 0x1n, amount: 850_000_000n },
  { token: 0x7e7an, amount: 500_000_000_000_000_000n },
];
const COMMITMENT = 0x61486ad824355eb32da28c2597f52a6ef67bcb53d789e75fd01906318b5fee0n;

const checkpoint = (epoch: bigint, commitment: bigint): Checkpoint => ({
  epoch,
  timestamp: 100n,
  nav: 600_000_000n,
  totalSupply: 600_000_000_000n,
  sharePriceWad: 10n ** 15n,
  holdingsCommitment: "0x" + commitment.toString(16),
  proofBlock: 5n,
});

const disclosure = (amount = "850000000", salt = "0x5") =>
  parseDisclosure(
    JSON.stringify({
      vault: "0xa017",
      epoch: "3",
      holdings: [
        { token: "0x1", amount },
        { token: "0x7e7a", amount: "500000000000000000" },
      ],
      salt,
    }),
  );

describe("holdings disclosure", () => {
  it("matches the commitment the Cairo NAV program outputs", () => {
    expect(holdingsCommitment(HOLDINGS, 0x5n)).toBe(COMMITMENT);
  });

  it("verifies against the checkpoint of its epoch", () => {
    const result = checkDisclosure(disclosure(), "0x0a017", [checkpoint(2n, 1n), checkpoint(3n, COMMITMENT)]);
    expect(result.ok && result.checkpoint.epoch).toBe(3n);
  });

  it("refuses a wrong amount, salt, vault or epoch", () => {
    const proven = [checkpoint(3n, COMMITMENT)];
    expect(checkDisclosure(disclosure("850000001"), "0xa017", proven)).toEqual({
      ok: false,
      reason: "mismatch",
    });
    expect(checkDisclosure(disclosure(undefined, "0x6"), "0xa017", proven)).toEqual({
      ok: false,
      reason: "mismatch",
    });
    expect(checkDisclosure(disclosure(), "0xa018", proven)).toEqual({ ok: false, reason: "wrong-vault" });
    expect(checkDisclosure(disclosure(), "0xa017", [checkpoint(2n, COMMITMENT)])).toEqual({
      ok: false,
      reason: "no-checkpoint",
    });
  });

  it("rejects malformed input", () => {
    expect(() => parseDisclosure("not json")).toThrow("not valid JSON");
    expect(() => parseDisclosure("{}")).toThrow("vault, epoch and salt");
    expect(() =>
      parseDisclosure(JSON.stringify({ vault: "0x1", epoch: "1", salt: "0x1", holdings: [] })),
    ).toThrow("no holdings");
    expect(() =>
      parseDisclosure(
        JSON.stringify({ vault: "0x1", epoch: "1", salt: "0x1", holdings: [{ token: "0x1", amount: "-5" }] }),
      ),
    ).toThrow("token and an amount");
  });
});
