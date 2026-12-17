import { describe, expect, it } from "vitest";

import { FeltReader } from "./felt";
import {
  createProblems,
  newPoolKey,
  nullifierKeyHash,
  serializeCreateParams,
  type CreateVaultParams,
} from "./factory";
import type { Guards } from "./vault";

const GUARDS: Guards = {
  maxNavAge: 86_400n,
  minEpochInterval: 3_600n,
  lossStopBps: 2_000,
  minLeaderStakeBps: 500,
  payoutToleranceBps: 50,
  vaultDepositCap: 0n,
  depositorCap: 0n,
  escapeDelay: 259_200n,
  escapeUnshieldWindow: 172_800n,
  maxTradeBps: 5_000,
  maxSlippageBps: 100,
};

const PARAMS: CreateVaultParams = {
  name: "Index One",
  symbol: "vIDX",
  asset: "0x1",
  tokens: ["0x2"],
  guardian: "0x6a",
  nullifierKeyHash: 0x99n,
  fees: { entryFeeBps: 50, exitFeeBps: 50, managementFeeBps: 200 },
  guards: GUARDS,
  salt: 7n,
};
const ALLOWED = [
  { token: "0x1", pairId: 1n },
  { token: "0x2", pairId: 2n },
];

describe("create vault", () => {
  it("matches the Cairo test vector for the pool key hash", () => {
    // From tests/test_strk20_vectors.cairo.
    expect(nullifierKeyHash(0x5eed0f7e57acc0n)).toBe(
      0x1fef28bf829c5488392ba0817d66b3b9844e4f8d33f9ca9487bcd6c703567ben,
    );
  });

  it("makes distinct keys on the STARK curve", () => {
    const a = newPoolKey();
    expect(a).toBeGreaterThan(0n);
    expect(a).toBeLessThan(0x800000000000011000000000000000000000000000000000000000000000001n);
    expect(newPoolKey()).not.toBe(a);
  });

  it("serializes the params in Cairo Serde order", () => {
    const r = new FeltReader(serializeCreateParams(PARAMS));
    expect(r.text()).toBe("Index One");
    expect(r.text()).toBe("vIDX");
    expect(r.felt()).toBe(1n);
    expect(r.array((x) => x.felt())).toEqual([2n]);
    expect(r.felt()).toBe(0x6an);
    expect(r.felt()).toBe(0x99n);
    expect([r.number(), r.number(), r.number()]).toEqual([50, 50, 200]);
    expect(r.felt()).toBe(86_400n);
    for (let i = 0; i < 11; i++) r.felt();
    expect(r.felt()).toBe(100n);
    expect(r.felt()).toBe(7n);
    expect(() => r.felt()).toThrow();
  });

  it("accepts sound params", () => {
    expect(createProblems(PARAMS, "0x1eade", ALLOWED)).toEqual([]);
  });

  it("explains each rule the factory enforces", () => {
    const bad: CreateVaultParams = {
      ...PARAMS,
      name: " ",
      tokens: ["0x1", "0x3"],
      guardian: "0x1eade",
      nullifierKeyHash: 0n,
      fees: { entryFeeBps: 501, exitFeeBps: 0, managementFeeBps: 0 },
      guards: { ...GUARDS, maxSlippageBps: 0, minEpochInterval: 90_000n },
    };
    const problems = createProblems(bad, "0x1eade", ALLOWED);
    expect(problems).toEqual([
      "Give the vault a name.",
      "Every traded token must be on the factory's list.",
      "List each traded token once, without the base asset.",
      "The guardian must be a different account from you.",
      "Make the vault's pool key.",
      "The entry fee can be at most 5%.",
      "The minimum time between NAV epochs must be under the NAV age limit.",
      "Slippage must be between 0.01% and 10%.",
    ]);
  });
});
