/** Pure calculations that mirror the vault contract, used for display and slippage guards. */

export const BPS_DENOMINATOR = 10_000n;

/** Value of one whole share in base-asset units, or `null` before the first deposit. */
export function sharePrice(totalAssets: bigint, totalSupply: bigint, shareDecimals: number): bigint | null {
  if (totalSupply === 0n) return null;
  return (totalAssets * 10n ** BigInt(shareDecimals)) / totalSupply;
}

/** Value of `shares` in base-asset units at the vault's current NAV. */
export function sharesValue(shares: bigint, totalAssets: bigint, totalSupply: bigint): bigint {
  if (totalSupply === 0n) return 0n;
  return (shares * totalAssets) / totalSupply;
}

/** Applies a slippage tolerance to an expected amount, rounding down. */
export function withSlippage(expected: bigint, toleranceBps: number): bigint {
  if (toleranceBps < 0 || toleranceBps > Number(BPS_DENOMINATOR)) {
    throw new RangeError("tolerance must be between 0 and 10000 bps");
  }
  return (expected * (BPS_DENOMINATOR - BigInt(toleranceBps))) / BPS_DENOMINATOR;
}

/** Share of `part` in `total`, in basis points, rounding down. */
export function weightBps(part: bigint, total: bigint): number {
  if (total === 0n) return 0;
  return Number((part * BPS_DENOMINATOR) / total);
}
