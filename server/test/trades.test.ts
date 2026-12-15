import { describe, expect, it } from "vitest";
import { planTrades, privacyInvokeCalldata } from "../src/trades.js";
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

describe("privacyInvokeCalldata", () => {
  it("encodes in Cairo Serde order", () => {
    const calldata = privacyInvokeCalldata(
      { tokenIn: USDC, tokenOut: WETH, amountIn: 5n, minAmountOut: 4n },
      0xabcn,
      [7n],
    );
    expect(calldata).toEqual([USDC, "0x5", WETH, "0x4", "0xabc", "0x1", "0x7"]);
  });

  it("rejects amounts over u128", () => {
    expect(() =>
      privacyInvokeCalldata({ tokenIn: USDC, tokenOut: WETH, amountIn: 1n << 128n, minAmountOut: 0n }, 1n),
    ).toThrow("u128");
  });
});
