import { describe, expect, it } from "vitest";
import {
  FeltReader,
  PrivateVaultClient,
  readCheckpoint,
  readTrackRecord,
  readWithdrawal,
  returnBps,
} from "./private-vault-client";
import { shieldFromShadow, supportsStrk20, unshieldToShadow } from "./strk20";

const U128 = 1n << 128n;

describe("decoders", () => {
  it("reads a checkpoint", () => {
    const felts = ["0x2", "0x64", "0x5", "0x0", "0x7", "0x0", (U128 + 1n).toString(), "0x0", "0xaa", "0xbb"];
    const cp = readCheckpoint(new FeltReader(felts));
    expect(cp.epoch).toBe(2n);
    expect(cp.nav).toBe(5n);
    expect(cp.totalSupply).toBe(7n);
    expect(cp.sharePriceWad).toBe(U128 + 1n);
    expect(cp.poolRoot.endsWith("bb")).toBe(true);
  });

  it("reads a track record", () => {
    const tr = readTrackRecord(
      new FeltReader(["0x3", "0xa", "0x0", "0xb", "0x0", "0xc", "0x0", "0x64", "0x1f4"]),
    );
    expect(tr).toMatchObject({
      checkpoints: 3n,
      latestSharePriceWad: 11n,
      drawdownBps: 100,
      maxDrawdownBps: 500,
    });
  });

  it("reads a withdrawal", () => {
    const w = readWithdrawal(new FeltReader(["0x1", "0x2", "0x9", "0x0", "0x10", "0x1"]));
    expect(w.status).toBe("pending");
    expect(w.shares).toBe(9n);
  });

  it("throws on short responses", () => {
    expect(() => readCheckpoint(new FeltReader(["0x1"]))).toThrow("too short");
  });

  it("computes returns", () => {
    expect(returnBps(100n, 110n)).toBe(1_000);
    expect(returnBps(100n, 90n)).toBe(-1_000);
    expect(returnBps(0n, 1n)).toBe(0);
  });
});

describe("calls", () => {
  const client = new PrivateVaultClient("0xabc", {} as never);
  it("approves then deposits", () => {
    const calls = client.depositCalls("0x1", 5n, "0x2", 3n);
    expect(calls.map((c) => c.entrypoint)).toEqual(["approve", "deposit"]);
    expect(calls[1]!.calldata).toEqual(["0x5", "0x0", "0x2", "0x3", "0x0"]);
  });
});

describe("STRK20", () => {
  it("detects wallet support", () => {
    expect(supportsStrk20({})).toBe(false);
    expect(
      supportsStrk20({ strk20Balances() {}, strk20ShadowAccountCommitment() {}, strk20PrepareInvoke() {} }),
    ).toBe(true);
  });

  it("builds actions and rejects zero", () => {
    expect(unshieldToShadow("0x1", 5n, "0x9")).toEqual([
      { type: "withdraw", token: "0x1", amount: 5n, recipient: "0x9" },
    ]);
    expect(shieldFromShadow("0x1", 2n)[0]!.type).toBe("deposit");
    expect(() => unshieldToShadow("0x1", 0n, "0x9")).toThrow();
  });
});
