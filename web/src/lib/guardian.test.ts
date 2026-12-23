import { describe, expect, it } from "vitest";

import { autoNavMessage, holdingsCommitment, parseDisclosure, verifyDisclosure } from "./guardian";

// Computed with the guardian's own `holdingsCommitment` and `holdingsSaltFor`, so the browser
// check and the guardian agree on what a NAV commits to.
const SALT = 0x579fe6c42e85a31e31fcb620e441e0ced7cd297c37304c63c514ee142e6a67fn;
const COMMITMENT = 0x26c560b65f6e9ed8fc875b7c2013e95a5c428b5728d2ab26283ea8fec83cbc3n;
const holdings = [
  { token: 0x1n, amount: 1000n },
  { token: 0x2n, amount: 5n * 10n ** 18n + (3n << 130n) },
];

describe("holdings disclosure", () => {
  it("builds the same commitment as the guardian", () => {
    expect(holdingsCommitment(holdings, SALT)).toBe(COMMITMENT);
  });

  it("accepts the exact amounts and rejects any change", () => {
    const d = parseDisclosure(
      JSON.stringify({
        vault: "0xa017",
        epoch: "1",
        salt: "0x" + SALT.toString(16),
        holdings: holdings.map((h) => ({ token: "0x" + h.token.toString(16), amount: h.amount.toString() })),
      }),
    );
    expect(verifyDisclosure(d, COMMITMENT)).toBe(true);
    const off = { ...d, holdings: [d.holdings[0]!, { ...d.holdings[1]!, amount: "1" }] };
    expect(verifyDisclosure(off, COMMITMENT)).toBe(false);
    expect(verifyDisclosure({ ...d, salt: "0x1" }, COMMITMENT)).toBe(false);
  });

  it("refuses files that are not disclosures", () => {
    expect(() => parseDisclosure("{}")).toThrow("not a holdings disclosure");
    expect(() =>
      parseDisclosure(JSON.stringify({ vault: "0x1", epoch: "1", salt: "0x1", holdings: [] })),
    ).toThrow("no holdings");
  });
});

describe("automatic NAV consent", () => {
  it("signs the same message the guardian checks", () => {
    // From the guardian's own autoNavMessage for vault 0xa017.
    expect(autoNavMessage(0xa017n)).toBe(0x18e40c14c7ac2276cef30ecb8b37f9bd48ceb432a43e5c88f0b984666a78794n);
  });
});
