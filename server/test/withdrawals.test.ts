import { describe, expect, it } from "vitest";
import { planWithdrawal } from "../src/withdrawals.js";
import { ONE_ETH, ONE_USDC, USDC, WETH } from "./fixtures.js";

const base = {
  shares: 1_000n * ONE_USDC * 1_000n,
  exitFeeBps: 0,
  checkpointNav: 10_000n * ONE_USDC,
  checkpointSupply: 10_000n * ONE_USDC * 1_000n,
  prices: new Map([
    [USDC, ONE_USDC],
    [WETH, 3_000n * ONE_USDC],
  ]),
  scales: new Map([
    [USDC, ONE_USDC],
    [WETH, ONE_ETH],
  ]),
  baseAsset: USDC,
  payoutToleranceBps: 50,
};

describe("planWithdrawal", () => {
  it("pays from the base asset first", () => {
    const plan = planWithdrawal({ ...base, vaultBalances: new Map([[USDC, 5_000n * ONE_USDC]]) });
    expect(plan.shortfall).toBe(0n);
    expect(plan.payouts).toEqual([{ token: USDC, amount: plan.owed }]);
  });

  it("tops up with other tokens", () => {
    const plan = planWithdrawal({
      ...base,
      vaultBalances: new Map([
        [USDC, 400n * ONE_USDC],
        [WETH, ONE_ETH],
      ]),
    });
    expect(plan.shortfall).toBe(0n);
    expect(plan.payouts[0]).toEqual({ token: USDC, amount: 400n * ONE_USDC });
    expect(plan.payouts[1]!.token).toBe(WETH);
  });

  it("reports a shortfall when public balances are too small", () => {
    const plan = planWithdrawal({ ...base, vaultBalances: new Map([[USDC, 10n * ONE_USDC]]) });
    expect(plan.payouts).toEqual([]);
    expect(plan.shortfall).toBeGreaterThan(0n);
  });

  it("charges the exit fee in shares", () => {
    const plain = planWithdrawal({ ...base, vaultBalances: new Map([[USDC, 5_000n * ONE_USDC]]) });
    const fee = planWithdrawal({ ...base, exitFeeBps: 50, vaultBalances: new Map([[USDC, 5_000n * ONE_USDC]]) });
    expect(fee.owed).toBeLessThan(plain.owed);
  });
});
