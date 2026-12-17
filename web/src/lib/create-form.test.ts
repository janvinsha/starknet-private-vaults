import { describe, expect, it } from "vitest";

import { DEFAULT_FORM, durationToSeconds, poolKeyFile, randomSalt, readCreateForm } from "./create-form";
import { createProblems } from "./factory";

describe("create form", () => {
  it("reads durations in hours and days", () => {
    expect(durationToSeconds("24", 3600)).toBe(86_400n);
    expect(durationToSeconds("1.5", 3600)).toBe(5_400n);
    expect(durationToSeconds("0.25", 86_400)).toBe(21_600n);
    expect(durationToSeconds("-1", 3600)).toBeNull();
    expect(durationToSeconds("1.234", 3600)).toBeNull();
    expect(durationToSeconds("", 3600)).toBeNull();
  });

  it("turns the defaults into terms the factory accepts", () => {
    const read = readCreateForm(DEFAULT_FORM, 6);
    if (read.unreadable.length > 0 || !("guards" in read)) throw new Error("defaults unreadable");
    expect(read.fees).toEqual({ entryFeeBps: 50, exitFeeBps: 50, managementFeeBps: 200 });
    expect(read.guards).toMatchObject({
      maxNavAge: 86_400n,
      minEpochInterval: 3_600n,
      lossStopBps: 2_000,
      minLeaderStakeBps: 100,
      payoutToleranceBps: 50,
      vaultDepositCap: 0n,
      depositorCap: 0n,
      escapeDelay: 259_200n,
      escapeUnshieldWindow: 172_800n,
      maxTradeBps: 2_500,
      maxSlippageBps: 100,
    });
    const problems = createProblems(
      {
        name: "Blue",
        symbol: "vBLUE",
        asset: "0x1",
        tokens: [],
        guardian: "0x2",
        nullifierKeyHash: 5n,
        fees: read.fees,
        guards: read.guards,
        salt: 1n,
      },
      "0x3",
      [{ token: "0x1", pairId: 1n }],
    );
    expect(problems).toEqual([]);
  });

  it("names every field it can't read", () => {
    const read = readCreateForm(
      { ...DEFAULT_FORM, entryFee: "abc", escapeDelayDays: "", vaultCap: "1.0000001" },
      6,
    );
    expect(read.unreadable).toEqual(["Entry fee", "Escape delay", "Vault cap"]);
  });

  it("reads caps in whole tokens", () => {
    const read = readCreateForm({ ...DEFAULT_FORM, vaultCap: "1000", depositorCap: "2.5" }, 6);
    if (!("guards" in read)) throw new Error("unreadable");
    expect(read.guards.vaultDepositCap).toBe(1_000_000_000n);
    expect(read.guards.depositorCap).toBe(2_500_000n);
  });

  it("makes non-zero salts and a key file that names the hash", () => {
    expect(randomSalt()).toBeGreaterThan(0n);
    const file = JSON.parse(poolKeyFile("Blue", 0xabcn, 0x123n, "sepolia"));
    expect(file.pool_key).toBe("0xabc");
    expect(file.nullifier_key_hash).toBe("0x123");
  });
});
