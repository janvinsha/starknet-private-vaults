import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  channelKey,
  channelMarker,
  derivePublicKey,
  encryptAmount,
  expectedOutput,
  messageHash,
  noteId,
  nullifier,
  snapshotHash,
  tokensHash,
  type NavReportInput,
} from "../src/nav.js";

// The same vectors `tests/test_strk20_vectors.cairo` checks against the Cairo hashing.
const vectors = JSON.parse(
  readFileSync(new URL("./fixtures/strk20-vectors.json", import.meta.url), "utf8"),
  (_k, v) => (typeof v === "string" && v.startsWith("0x") ? BigInt(v) : v),
);

const sender = 0x5e4dn;
const recipient = 0xacc0n;
const key = 0x5eed0f7e57acc0n;
const token = 0x7e7an;

describe("STRK20 vectors", () => {
  it("match the Cairo pool hashes", () => {
    const pub = derivePublicKey(key);
    expect(pub).toBe(vectors.publicKey);
    const ck = channelKey(sender, 0x5e4de4n, recipient, pub);
    expect(ck).toBe(vectors.channelKey);
    expect(channelMarker(ck, sender, recipient, pub)).toBe(vectors.channelMarker);
    expect(noteId(ck, token, 3)).toBe(vectors.noteId);
    expect(nullifier(ck, token, 3, key)).toBe(vectors.nullifier);
    expect(encryptAmount(123456789n, 77n, ck, token, 3)).toBe(vectors.encrypted);
  });

  it("match the Cairo NAV output and message hash", () => {
    const pub = derivePublicKey(key);
    const ck = channelKey(sender, 0x5e4de4n, recipient, pub);
    const input: NavReportInput = {
      vault: 0xa017n,
      ownerPrivateKey: key,
      holdingsSalt: 0x5n,
      tokens: [
        { token: 0x1n, scale: 1_000_000n, price: 1_000_000n, vaultBalance: 500_000_000n, accountBalance: 100_000_000n },
        { token, scale: 10n ** 18n, price: 3_000_000_000n, vaultBalance: 0n, accountBalance: 0n },
      ],
      notes: [
        { sender, channelKey: ck, tokenIndex: 1, index: 0, amount: 5n * 10n ** 17n },
        { sender, channelKey: ck, tokenIndex: 0, index: 0, amount: 250_000_000n },
      ],
    };
    const th = tokensHash(input.tokens);
    expect(th).toBe(vectors.tokensHash);
    const sh = snapshotHash(2n, 2_000_000_000n, th);
    expect(sh).toBe(vectors.snapshotHash);
    const output = expectedOutput(input, { epoch: 2n, snapshotHash: sh });
    expect(output).toEqual(vectors.output);
    expect(messageHash(0xbeefn, output)).toBe(vectors.message);
  });
});
