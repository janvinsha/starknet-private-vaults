import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  expectedOutput,
  noteCommitment,
  nullifierLeaf,
  serializeNavInput,
  treePath,
  type NavInput,
} from "../src/nav.js";

// The same input the Cairo NAV program is run on in nav_program/fixtures. The expected output
// was produced by `scarb execute` on that program, so this pins the TypeScript hashing to Cairo.
const fixtures = new URL("../../nav_program/fixtures/", import.meta.url);
const readJson = (name: string): string[] => JSON.parse(readFileSync(new URL(name, fixtures), "utf8"));

function sampleInput(): NavInput {
  const nfTree = treePath([nullifierLeaf(0n, 0n)], 0);
  const notes = [
    { token: 0x2n, amount: 5n * 10n ** 17n, salt: 0x1n },
    { token: 0x1n, amount: 250_000_000n, salt: 0x7n },
  ];
  const commitments = notes.map((n) => noteCommitment(0xacn, n.token, n.amount, n.salt));
  const noteTree = (i: number) => treePath(commitments, i);
  return {
    epoch: 2n,
    totalSupply: 2_000_000_000n,
    tokens: [
      { token: 0x1n, scale: 1_000_000n, price: 1_000_000n, vaultBalance: 500_000_000n, accountBalance: 100_000_000n },
      { token: 0x2n, scale: 10n ** 18n, price: 3_000_000_000n, vaultBalance: 0n, accountBalance: 0n },
    ],
    owner: 0xacn,
    nullifierKey: 0x99n,
    noteRoot: noteTree(0).root,
    nullifierRoot: nfTree.root,
    notes: [
      { tokenIndex: 1, amount: notes[0]!.amount, salt: notes[0]!.salt, leafIndex: 0n, path: noteTree(0).path },
      { tokenIndex: 0, amount: notes[1]!.amount, salt: notes[1]!.salt, leafIndex: 1n, path: noteTree(1).path },
    ],
    absenceProofs: [0, 1].map(() => ({ value: 0n, nextValue: 0n, leafIndex: 0n, path: nfTree.path })),
    holdingsSalt: 0x5n,
  };
}

describe("NAV program vector", () => {
  it("serializes to the fixture the Cairo program runs on", () => {
    const felts = serializeNavInput(sampleInput()).map((f) => BigInt(f));
    expect(felts).toEqual(readJson("sample_input.json").map((f) => BigInt(f)));
  });

  it("matches the Cairo program's output", () => {
    const output = expectedOutput(sampleInput());
    expect(output).toEqual(readJson("sample_output.json").map((f) => BigInt(f)));
    // 600 USDC public, 250 USDC in a note, 0.5 WETH at $3,000.
    expect(output[3]).toBe(2_350_000_000n);
  });
});
