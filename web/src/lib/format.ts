/** Fixed-point helpers for token amounts held as bigint base units. */

const DISPLAY_DECIMALS = 4;

/** Formats `value` base units of a token with `decimals` decimals, trimming trailing zeros. */
export function formatUnits(value: bigint, decimals: number, maxFraction = DISPLAY_DECIMALS): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  let fraction = (abs % base).toString().padStart(decimals, "0").slice(0, maxFraction);
  fraction = fraction.replace(/0+$/, "");
  const wholeText = whole.toLocaleString("en-US");
  return `${negative ? "-" : ""}${wholeText}${fraction ? `.${fraction}` : ""}`;
}

/**
 * Parses a user-typed decimal string into base units. Returns `null` for anything that is not a
 * plain non-negative decimal or that has more fractional digits than the token supports.
 */
export function parseUnits(text: string, decimals: number): bigint | null {
  const trimmed = text.trim();
  if (!/^\d*\.?\d*$/.test(trimmed) || trimmed === "" || trimmed === ".") return null;
  const [whole = "", fraction = ""] = trimmed.split(".");
  if (fraction.length > decimals) return null;
  return BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
}

/** Formats basis points as a percentage, e.g. 50 -> "0.5%". */
export function formatBps(bps: number): string {
  return `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
}

/** Shortens an address for display, e.g. 0x1234…abcd. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** Exact decimal string for an input field, without grouping or rounding. */
export function toInputValue(value: bigint, decimals: number): string {
  return formatUnits(value, decimals, decimals).replaceAll(",", "");
}
