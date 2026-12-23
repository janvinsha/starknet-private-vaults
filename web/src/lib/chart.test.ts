import { describe, expect, it } from "vitest";

import { layoutLine, pathOf } from "@/lib/chart";

describe("layoutLine", () => {
  it("spans the box, highest price at the top", () => {
    const pts = layoutLine(
      [
        { time: 0n, value: 100n },
        { time: 10n, value: 200n },
      ],
      120,
      60,
      10,
    );
    expect(pts).toEqual([
      { x: 10, y: 50 },
      { x: 110, y: 10 },
    ]);
    expect(pathOf(pts)).toBe("M10.0,50.0 L110.0,10.0");
  });

  it("centres a single or flat series", () => {
    expect(layoutLine([{ time: 5n, value: 1n }], 100, 40, 4)).toEqual([{ x: 50, y: 20 }]);
    expect(layoutLine([], 1, 1, 0)).toEqual([]);
  });
});
