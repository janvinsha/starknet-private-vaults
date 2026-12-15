import { describe, expect, it } from "vitest";
import { GuardEngine } from "../src/guards.js";
import { ONE_ETH, ONE_USDC, STRK, USDC, WETH, onchainGuards, serverGuards, vaultState } from "./fixtures.js";

const engine = new GuardEngine(onchainGuards, serverGuards);
const good = { tokenIn: USDC, tokenOut: WETH, amountIn: 900n * ONE_USDC, minAmountOut: (ONE_ETH * 3n) / 10n - ONE_ETH / 1000n };

describe("GuardEngine", () => {
  it("passes a normal trade", () => {
    expect(engine.checkTrade(vaultState(), good, [])).toEqual({ ok: true, reasons: [] });
  });

  it.each([
    [{ paused: true }, "vault is paused"],
    [{ tradingHalted: true }, "loss stop has halted trading"],
    [{ escapeMode: true }, "vault is in escape mode"],
    [{ now: 999_000 + 86_401 }, "NAV is stale"],
    [{ leaderLockedShares: 1n }, "leader stake below minimum"],
  ])("refuses when vault state is %o", (override, reason) => {
    expect(engine.checkTrade(vaultState(override), good, []).reasons).toContain(reason);
  });

  it("refuses tokens off the allow-list", () => {
    const result = engine.checkTrade(vaultState(), { ...good, tokenOut: STRK }, []);
    expect(result.reasons).toContain("output token not allowed");
  });

  it("caps a single trade at its share of NAV", () => {
    const result = engine.checkTrade(
      vaultState(),
      { ...good, amountIn: 1_100n * ONE_USDC, minAmountOut: 0n },
      [],
    );
    expect(result.reasons).toContain("trade too large for NAV");
  });

  it("caps daily turnover", () => {
    const history = [{ at: 999_000, value: 2_500n * ONE_USDC }];
    const result = engine.checkTrade(vaultState(), good, history);
    expect(result.reasons).toContain("daily turnover limit reached");
  });

  it("ignores turnover older than a day", () => {
    const history = [{ at: 1_000_000 - 86_401, value: 2_500n * ONE_USDC }];
    expect(engine.checkTrade(vaultState(), good, history).ok).toBe(true);
  });

  it("enforces the cooldown", () => {
    const history = [{ at: 999_900, value: 1n }];
    expect(engine.checkTrade(vaultState(), good, history).reasons).toContain("trade cooldown active");
  });

  it("refuses a loose minimum output", () => {
    const result = engine.checkTrade(vaultState(), { ...good, minAmountOut: 0n }, []);
    expect(result.reasons).toContain("minimum output below slippage limit");
  });

  it("limits position size", () => {
    const state = vaultState({
      holdings: new Map([
        [USDC, 4_000n * ONE_USDC],
        [WETH, 2n * ONE_ETH],
      ]),
    });
    const result = engine.checkTrade(state, good, []);
    expect(result.reasons).toContain("position would exceed limit");
  });
});
