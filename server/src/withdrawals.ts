import { BPS, bpsOfUp, mulDivUp, sharesToAssets } from "./math.js";
import type { Address, TokenAmount } from "./types.js";

export interface WithdrawalPlanInput {
  shares: bigint;
  exitFeeBps: number;
  checkpointNav: bigint;
  checkpointSupply: bigint;
  /** Public balances the vault contract holds now, by token. */
  vaultBalances: Map<Address, bigint>;
  prices: Map<Address, bigint>;
  scales: Map<Address, bigint>;
  baseAsset: Address;
  payoutToleranceBps: number;
}

export interface WithdrawalPlan {
  owed: bigint;
  payouts: TokenAmount[];
  /** Base-asset value still to unshield into the vault before paying. */
  shortfall: bigint;
}

/**
 * Works out what a withdrawal is owed at a checkpoint, exactly as the vault will, and which
 * public balances pay it: the base asset first, then other tokens. If the vault holds too
 * little publicly, `shortfall` says how much to bring out of the pool first.
 */
export function planWithdrawal(input: WithdrawalPlanInput): WithdrawalPlan {
  const fee = bpsOfUp(input.shares, input.exitFeeBps);
  const owed = sharesToAssets(input.shares - fee, input.checkpointNav, input.checkpointSupply);
  const payouts: TokenAmount[] = [];
  let remaining = owed;

  const order = [
    input.baseAsset,
    ...[...input.vaultBalances.keys()].filter((t) => t !== input.baseAsset),
  ];
  for (const token of order) {
    if (remaining === 0n) break;
    const balance = input.vaultBalances.get(token) ?? 0n;
    if (balance === 0n) continue;
    const price = input.prices.get(token);
    const scale = input.scales.get(token);
    if (!price || !scale) continue;
    // Round the token amount up so the paid value never lands below what is owed.
    const needed = mulDivUp(remaining, scale, price);
    const amount = needed > balance ? balance : needed;
    const value = (amount * price) / scale;
    payouts.push({ token, amount });
    remaining = value >= remaining ? 0n : remaining - value;
  }
  const paid = payouts.reduce(
    (sum, p) => sum + (p.amount * input.prices.get(p.token)!) / input.scales.get(p.token)!,
    0n,
  );
  const max = mulDivUp(owed, BPS + BigInt(input.payoutToleranceBps), BPS);
  if (remaining === 0n && paid > max) throw new Error("rounding pushed payout past tolerance");
  return { owed, payouts: remaining === 0n ? payouts : [], shortfall: remaining };
}
