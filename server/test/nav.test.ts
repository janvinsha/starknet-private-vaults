import { describe, expect, it } from "vitest";
import {
  decodeNoteAmount,
  encryptAmount,
  expectedOutput,
  noteId,
  pack,
  serializeNavReportInput,
  sortNotes,
  type NavReportInput,
} from "../src/nav.js";

const ck = 0xc4n;
const input: NavReportInput = {
  vault: 0xa017n,
  ownerPrivateKey: 0x99n,
  holdingsSalt: 0x5n,
  tokens: [
    { token: 0x1n, scale: 1_000_000n, price: 1_000_000n, vaultBalance: 500_000_000n, accountBalance: 0n },
    { token: 0x2n, scale: 10n ** 18n, price: 3_000_000_000n, vaultBalance: 0n, accountBalance: 0n },
  ],
  notes: [
    { sender: 0x5n, channelKey: ck, tokenIndex: 1, index: 0, amount: 25n * 10n ** 16n },
    { sender: 0x5n, channelKey: ck, tokenIndex: 1, index: 1, amount: 25n * 10n ** 16n },
  ],
};

describe("notes", () => {
  it("decodes open and encrypted amounts", () => {
    expect(decodeNoteAmount(pack(1n, 42n), ck, 0x2n, 0)).toBe(42n);
    const packed = pack(9n, encryptAmount(42n, 9n, ck, 0x2n, 0));
    expect(decodeNoteAmount(packed, ck, 0x2n, 0)).toBe(42n);
  });

  it("sorts by note id and rejects duplicates", () => {
    const sorted = sortNotes(input);
    const ids = sorted.map((n) => noteId(n.channelKey, input.tokens[n.tokenIndex]!.token, n.index));
    expect([...ids].sort((a, b) => (a < b ? -1 : 1))).toEqual(ids);
    expect(() => sortNotes({ ...input, notes: [input.notes[0]!, input.notes[0]!] })).toThrow();
  });
});

describe("NAV report input", () => {
  it("prices notes and public balances", () => {
    const output = expectedOutput(input, { epoch: 2n, snapshotHash: 0x123n });
    expect(output).toHaveLength(7);
    expect(output[0]).toBe(0xa017n);
    // 500 USDC + 0.5 WETH at $3,000.
    expect(output[3]).toBe(2_000_000_000n);
    expect(output[4]).toBe(0n);
  });

  it("serializes in Cairo order", () => {
    // vault, key, tokens len, 2 tokens * 9, notes len, 2 notes * 4, salt
    expect(serializeNavReportInput(input)).toHaveLength(3 + 18 + 1 + 8 + 1);
  });
});
