/** Layout for the share-price line, kept pure so it can be tested. */

export type ChartPoint = { x: number; y: number };

/**
 * Maps (time, price) points into a `width` by `height` box with `pad` around it. Prices are
 * scaled between their min and max, so a flat line sits in the middle.
 */
export function layoutLine(
  points: { time: bigint; value: bigint }[],
  width: number,
  height: number,
  pad: number,
): ChartPoint[] {
  if (points.length === 0) return [];
  const t0 = Number(points[0]!.time);
  const t1 = Number(points[points.length - 1]!.time);
  const values = points.map((p) => Number(p.value));
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const spanT = t1 - t0 || 1;
  const spanV = hi - lo;
  return points.map((p, i) => ({
    x: points.length === 1 ? width / 2 : pad + ((Number(p.time) - t0) / spanT) * (width - 2 * pad),
    y: spanV === 0 ? height / 2 : pad + (1 - (values[i]! - lo) / spanV) * (height - 2 * pad),
  }));
}

export const pathOf = (points: ChartPoint[]) =>
  points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
