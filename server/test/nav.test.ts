import { describe, expect, it } from "vitest";
import {
  TREE_DEPTH,
  expectedOutput,
  merkleRoot,
  noteCommitment,
  nullifierLeaf,
  serializeNavInput,
  treePath,
  zeroHashes,
  type NavInput,
} from "../src/nav.js";

describe("trees", () => {
  it("paths verify against their root", () => {
    const leaves = [11n, 22n, 33n];
    for (let i = 0; i < leaves.length; i++) {
      const { root, path } = treePath(leaves, i);
      expect(path).toHaveLength(TREE_DEPTH);
      expect(merkleRoot(leaves[i]!, BigInt(i), path)).toBe(root);
    }
  });

  it("an empty-ish tree matches the zero hashes", () => {
    const { root } = treePath([0n], 0);
    expect(root).toBe(zeroHashes()[TREE_DEPTH]);
  });
});

describe("NAV input", () => {
  const nfLeaf = nullifierLeaf(0n, 0n);
  const nfTree = treePath([nfLeaf], 0);
  const note = noteCommitment(0xacn, 0x2n, 5n * 10n ** 17n, 0x1n);
  const noteTree = treePath([note], 0);
  const input: NavInput = {
    epoch: 2n,
    totalSupply: 2_000_000_000n,
    tokens: [
      { token: 0x1n, scale: 1_000_000n, price: 1_000_000n, vaultBalance: 500_000_000n, accountBalance: 0n },
      { token: 0x2n, scale: 10n ** 18n, price: 3_000_000_000n, vaultBalance: 0n, accountBalance: 0n },
    ],
    owner: 0xacn,
    nullifierKey: 0x99n,
    noteRoot: noteTree.root,
    nullifierRoot: nfTree.root,
    notes: [{ tokenIndex: 1, amount: 5n * 10n ** 17n, salt: 0x1n, leafIndex: 0n, path: noteTree.path }],
    absenceProofs: [{ value: 0n, nextValue: 0n, leafIndex: 0n, path: nfTree.path }],
    holdingsSalt: 0x5n,
  };

  it("prices notes and public balances", () => {
    const output = expectedOutput(input);
    expect(output).toHaveLength(7);
    // 500 USDC + 0.5 WETH at $3,000.
    expect(output[3]).toBe(2_000_000_000n);
    expect(output[4]).toBe(0n);
  });

  it("serializes with length prefixes", () => {
    const felts = serializeNavInput(input);
    // epoch, supply (2), tokens len, 2 tokens * 9, 4 fields, notes len, 1 note (5 + 20),
    // proofs len, 1 proof (4 + 20), salt
    expect(felts).toHaveLength(1 + 2 + 1 + 18 + 4 + 1 + 25 + 1 + 24 + 1);
  });
});
