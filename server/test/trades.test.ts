import { describe, expect, it } from "vitest";
import { planTrades } from "../src/trades.js";
import { GuardEngine } from "../src/guards.js";
import { ONE_USDC, USDC, WETH, onchainGuards, serverGuards, vaultState } from "./fixtures.js";

describe("planTrades", () => {
  it("splits a large move into capped slices that each pass the guards", () => {
    const state = vaultState();
    const trades = planTrades(state, serverGuards, USDC, WETH, 2_500n * ONE_USDC);
    expect(trades.map((t) => t.amountIn)).toEqual([
      1_000n * ONE_USDC,
      1_000n * ONE_USDC,
      500n * ONE_USDC,
    ]);
    const engine = new GuardEngine(onchainGuards, { ...serverGuards, maxDailyTurnoverBps: 10_000 });
    expect(engine.checkTrade(state, trades[0]!, []).ok).toBe(true);
  });
});
