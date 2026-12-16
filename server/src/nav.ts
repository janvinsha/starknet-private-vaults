import { hash } from "starknet";
import { mulDivDown } from "./math.js";

/**
 * Builds the NAV program's input from the vault's notes and checks the result the way the
 * program will. Hashing matches `src/nav_hash.cairo` and `src/nav_program.cairo` exactly.
 */

export const TREE_DEPTH = 20;
/** Cairo short-string literal ('ABC') as a felt. */
function shortStringFelt(text: string): bigint {
  if (text.length > 31 || !/^[\x00-\x7f]*$/.test(text)) throw new Error("not a short string");
  return BigInt("0x" + (Buffer.from(text, "ascii").toString("hex") || "0"));
}

const NOTE_TAG = shortStringFelt("PV_NOTE");
const NULLIFIER_TAG = shortStringFelt("PV_NULLIFIER");
const NULLIFIER_LEAF_TAG = shortStringFelt("PV_NF_LEAF");
const NULLIFIER_KEY_TAG = shortStringFelt("PV_NK");
const U128 = 1n << 128n;

export function poseidon(values: bigint[]): bigint {
  return BigInt(hash.computePoseidonHashOnElements(values));
}

export const hashPair = (left: bigint, right: bigint) => poseidon([left, right]);

export function noteCommitment(owner: bigint, token: bigint, amount: bigint, salt: bigint) {
  return poseidon([NOTE_TAG, owner, token, amount, salt]);
}

export const nullifier = (commitment: bigint, key: bigint) =>
  poseidon([NULLIFIER_TAG, commitment, key]);
export const nullifierKeyHash = (key: bigint) => poseidon([NULLIFIER_KEY_TAG, key]);
export const nullifierLeaf = (value: bigint, next: bigint) =>
  poseidon([NULLIFIER_LEAF_TAG, value, next]);
export const poolRoot = (noteRoot: bigint, nullifierRoot: bigint) =>
  poseidon([noteRoot, nullifierRoot]);

export function zeroHashes(): bigint[] {
  const zeros = [0n];
  for (let i = 0; i < TREE_DEPTH; i++) zeros.push(hashPair(zeros[i]!, zeros[i]!));
  return zeros;
}

/** Root and the path of leaf `index`, for leaves at 0..n-1 of a sparse tree. */
export function treePath(leaves: bigint[], index: number): { root: bigint; path: bigint[] } {
  const zeros = zeroHashes();
  let level = [...leaves];
  let position = index;
  const path: bigint[] = [];
  for (let depth = 0; depth < TREE_DEPTH; depth++) {
    const sibling = position ^ 1;
    path.push(sibling < level.length ? level[sibling]! : zeros[depth]!);
    const next: bigint[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(hashPair(level[i]!, i + 1 < level.length ? level[i + 1]! : zeros[depth]!));
    }
    level = next.length > 0 ? next : [zeros[depth + 1]!];
    position = Math.floor(position / 2);
  }
  return { root: level[0]!, path };
}

export function merkleRoot(leaf: bigint, index: bigint, path: bigint[]): bigint {
  if (path.length !== TREE_DEPTH) throw new Error("bad path length");
  let node = leaf;
  let position = index;
  for (const sibling of path) {
    node = position % 2n === 0n ? hashPair(node, sibling) : hashPair(sibling, node);
    position /= 2n;
  }
  return node;
}

export interface TokenSnapshot {
  token: bigint;
  scale: bigint;
  price: bigint;
  vaultBalance: bigint;
  accountBalance: bigint;
}

export interface NoteInput {
  tokenIndex: number;
  amount: bigint;
  salt: bigint;
  leafIndex: bigint;
  path: bigint[];
}

export interface AbsenceProof {
  value: bigint;
  nextValue: bigint;
  leafIndex: bigint;
  path: bigint[];
}

export interface NavInput {
  epoch: bigint;
  totalSupply: bigint;
  tokens: TokenSnapshot[];
  owner: bigint;
  nullifierKey: bigint;
  noteRoot: bigint;
  nullifierRoot: bigint;
  notes: NoteInput[];
  absenceProofs: AbsenceProof[];
  holdingsSalt: bigint;
}

const u256 = (v: bigint) => [v % U128, v / U128];

export function tokensHash(tokens: TokenSnapshot[]): bigint {
  const data: bigint[] = [BigInt(tokens.length)];
  for (const t of tokens) {
    data.push(t.token, ...u256(t.scale), ...u256(t.price));
    data.push(...u256(t.vaultBalance), ...u256(t.accountBalance));
  }
  return poseidon(data);
}

export function snapshotHash(epoch: bigint, totalSupply: bigint, tokensHashValue: bigint) {
  return poseidon([epoch, ...u256(totalSupply), tokensHashValue]);
}

/** The program's seven output felts, computed in TypeScript to check before proving. */
export function expectedOutput(input: NavInput): bigint[] {
  const totals = input.tokens.map((t) => t.vaultBalance + t.accountBalance);
  for (const note of input.notes) {
    totals[note.tokenIndex] = totals[note.tokenIndex]! + note.amount;
  }
  let nav = 0n;
  input.tokens.forEach((t, i) => (nav += mulDivDown(totals[i]!, t.price, t.scale)));
  const holdingsData: bigint[] = [BigInt(input.tokens.length)];
  input.tokens.forEach((t, i) => holdingsData.push(t.token, ...u256(totals[i]!)));
  holdingsData.push(input.holdingsSalt);
  const snapshot = snapshotHash(input.epoch, input.totalSupply, tokensHash(input.tokens));
  return [
    input.epoch,
    snapshot,
    poolRoot(input.noteRoot, input.nullifierRoot),
    ...u256(nav),
    poseidon(holdingsData),
    nullifierKeyHash(input.nullifierKey),
  ];
}

/** `poseidon(program_hash, poseidon(output))`, as the vault checks. */
export function fact(programHash: bigint, output: bigint[]): bigint {
  return poseidon([programHash, poseidon(output)]);
}

/** Serializes `NavInput` in Cairo Serde order, for `scarb execute --arguments-file`. */
export function serializeNavInput(input: NavInput): string[] {
  const out: bigint[] = [input.epoch, ...u256(input.totalSupply), BigInt(input.tokens.length)];
  for (const t of input.tokens) {
    out.push(t.token, ...u256(t.scale), ...u256(t.price));
    out.push(...u256(t.vaultBalance), ...u256(t.accountBalance));
  }
  out.push(input.owner, input.nullifierKey, input.noteRoot, input.nullifierRoot);
  out.push(BigInt(input.notes.length));
  for (const n of input.notes) {
    out.push(BigInt(n.tokenIndex), n.amount, n.salt, n.leafIndex, BigInt(n.path.length));
    out.push(...n.path);
  }
  out.push(BigInt(input.absenceProofs.length));
  for (const p of input.absenceProofs) {
    out.push(p.value, p.nextValue, p.leafIndex, BigInt(p.path.length), ...p.path);
  }
  out.push(input.holdingsSalt);
  return out.map((v) => "0x" + v.toString(16));
}
