export const BPS = 10_000n;
export const VIRTUAL_SHARES = 1_000n;
export const WAD = 10n ** 18n;

export function mulDivDown(x: bigint, y: bigint, d: bigint): bigint {
  if (d === 0n) throw new Error("division by zero");
  return (x * y) / d;
}

export function mulDivUp(x: bigint, y: bigint, d: bigint): bigint {
  if (d === 0n) throw new Error("division by zero");
  const p = x * y;
  return p === 0n ? 0n : (p - 1n) / d + 1n;
}

export function bpsOfUp(amount: bigint, bps: number): bigint {
  return mulDivUp(amount, BigInt(bps), BPS);
}

/** Same as the vault's `math::shares_to_assets`. */
export function sharesToAssets(shares: bigint, nav: bigint, supply: bigint): bigint {
  return mulDivDown(shares, nav + 1n, supply + VIRTUAL_SHARES);
}

/** Value of `amount` of a token in base-asset units, given its price per `scale`. */
export function valueOf(amount: bigint, price: bigint, scale: bigint): bigint {
  return mulDivDown(amount, price, scale);
}

export function navOf(state: {
  holdings: Map<string, bigint>;
  prices: Map<string, bigint>;
  scales: Map<string, bigint>;
}): bigint {
  let nav = 0n;
  for (const [token, amount] of state.holdings) {
    const price = state.prices.get(token);
    const scale = state.scales.get(token);
    if (price === undefined || scale === undefined) throw new Error(`no price for ${token}`);
    nav += valueOf(amount, price, scale);
  }
  return nav;
}
