/** Small calculations the forms need. */

export const BPS_DENOMINATOR = 10_000n;

/** Applies a slippage tolerance to an expected amount, rounding down. */
export function withSlippage(expected: bigint, toleranceBps: number): bigint {
  if (toleranceBps < 0 || toleranceBps > Number(BPS_DENOMINATOR)) {
    throw new RangeError("tolerance must be between 0 and 10000 bps");
  }
  return (expected * (BPS_DENOMINATOR - BigInt(toleranceBps))) / BPS_DENOMINATOR;
}

/** Formats a duration in seconds as the largest whole unit: "3 days", "4 hours", "45 minutes". */
export function formatDuration(seconds: bigint): string {
  const s = Number(seconds);
  const units: [number, string][] = [
    [86_400, "day"],
    [3_600, "hour"],
    [60, "minute"],
  ];
  for (const [size, name] of units) {
    if (s >= size) {
      const n = Math.floor(s / size);
      return `${n} ${name}${n === 1 ? "" : "s"}`;
    }
  }
  return `${s} second${s === 1 ? "" : "s"}`;
}

/** Earliest time another snapshot may be opened under the vault's epoch rules. */
export function nextNavSnapshotAt(
  snapshotTimestamp: bigint,
  minEpochInterval: bigint,
  maxNavAge: bigint,
  previousSnapshotProven: boolean,
): bigint {
  const minimumIntervalAt = snapshotTimestamp + minEpochInterval;
  if (previousSnapshotProven) return minimumIntervalAt;

  const maxAgeAt = snapshotTimestamp + maxNavAge;
  return minimumIntervalAt > maxAgeAt ? minimumIntervalAt : maxAgeAt;
}
