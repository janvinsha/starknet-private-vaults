import { ec, hash } from "starknet";
import { mulDivDown } from "./math.js";

/**
 * Builds the NAV reporter's private input from the vault account's notes in the STRK20 pool, and
 * checks the result the way the reporter will. Hashing matches `src/strk20/hashes.cairo`,
 * `src/nav_hash.cairo` and `src/strk20/proof_facts.cairo` exactly.
 */

/** Cairo short-string literal ('ABC') as a felt. */
export function shortStringFelt(text: string): bigint {
  if (text.length > 31 || !/^[\x00-\x7f]*$/.test(text)) throw new Error("not a short string");
  return BigInt("0x" + (Buffer.from(text, "ascii").toString("hex") || "0"));
}

const CHANNEL_MARKER_TAG = shortStringFelt("CHANNEL_MARKER_TAG:V1");
const CHANNEL_KEY_TAG = shortStringFelt("CHANNEL_KEY_TAG:V1");
const NULLIFIER_TAG = shortStringFelt("NULLIFIER_TAG:V1");
const NOTE_ID_TAG = shortStringFelt("NOTE_ID_TAG:V1");
const ENC_AMOUNT_TAG = shortStringFelt("ENC_AMOUNT_TAG:V1");
const NULLIFIER_KEY_TAG = shortStringFelt("PV_NK");
const HOLDINGS_SALT_TAG = shortStringFelt("VF_HOLDINGS_SALT");
export const OPEN_NOTE_SALT = 1n;
const U128 = 1n << 128n;
const U120 = 1n << 120n;

export function poseidon(values: bigint[]): bigint {
  return BigInt(hash.computePoseidonHashOnElements(values));
}

const u256 = (v: bigint) => [v % U128, v / U128];

// ---- STRK20 pool formats ----

export const channelKey = (sender: bigint, senderKey: bigint, recipient: bigint, recipientPub: bigint) =>
  poseidon([CHANNEL_KEY_TAG, sender, senderKey, recipient, recipientPub]);
export const channelMarker = (ck: bigint, sender: bigint, recipient: bigint, recipientPub: bigint) =>
  poseidon([CHANNEL_MARKER_TAG, ck, sender, recipient, recipientPub]);
export const noteId = (ck: bigint, token: bigint, index: number) =>
  poseidon([NOTE_ID_TAG, ck, token, BigInt(index), 0n]);
export const nullifier = (ck: bigint, token: bigint, index: number, ownerKey: bigint) =>
  poseidon([NULLIFIER_TAG, ck, token, BigInt(index), 0n, ownerKey]);
const encKey = (ck: bigint, token: bigint, index: number, salt: bigint) =>
  poseidon([ENC_AMOUNT_TAG, ck, token, BigInt(index), 0n, salt]) % U128;

export function pack(salt: bigint, amount: bigint): bigint {
  if (salt >= U120 || amount >= U128) throw new Error("bad note packing");
  return salt * U128 + amount;
}

export function unpack(packed: bigint): { salt: bigint; amount: bigint } {
  const salt = packed / U128;
  if (salt >= U120) throw new Error("bad note packing");
  return { salt, amount: packed % U128 };
}

export const encryptAmount = (amount: bigint, salt: bigint, ck: bigint, token: bigint, index: number) =>
  (amount + encKey(ck, token, index, salt)) % U128;

/** A note's amount: plain for an open note, decrypted for an encrypted one. */
export function decodeNoteAmount(packed: bigint, ck: bigint, token: bigint, index: number): bigint {
  const { salt, amount } = unpack(packed);
  if (salt === 0n) throw new Error("zero note salt");
  if (salt === OPEN_NOTE_SALT) return amount;
  return (amount - encKey(ck, token, index, salt) + U128) % U128;
}

/** The x coordinate of `key * G`, the public key the pool stores for a registered user. */
export function derivePublicKey(privateKey: bigint): bigint {
  return BigInt(ec.starkCurve.getStarkKey("0x" + privateKey.toString(16)));
}

// ---- Proof facts ----

/** The hash the virtual OS reports for an L2-to-L1 message from `from` to address zero. */
export const messageHash = (from: bigint, payload: bigint[]) =>
  poseidon([from, 0n, BigInt(payload.length), ...payload]);

// ---- NAV ----

export interface TokenSnapshot {
  token: bigint;
  scale: bigint;
  price: bigint;
  vaultBalance: bigint;
}

/** One note the vault owns, as its pool key opens it. */
export interface NoteOpening {
  sender: bigint;
  channelKey: bigint;
  tokenIndex: number;
  index: number;
}

/** A note opening with the amount the pool holds for it, as note discovery returns it. */
export interface OpenedNote extends NoteOpening {
  amount: bigint;
}

export interface NavReportInput {
  vault: bigint;
  ownerPrivateKey: bigint;
  tokens: TokenSnapshot[];
  notes: OpenedNote[];
  holdingsSalt: bigint;
}

/** What the vault stored at its latest snapshot, read from `latest_snapshot()`. */
export interface SnapshotInfo {
  epoch: bigint;
  snapshotHash: bigint;
}

export function tokensHash(tokens: TokenSnapshot[]): bigint {
  const data: bigint[] = [BigInt(tokens.length)];
  for (const t of tokens) {
    data.push(t.token, ...u256(t.scale), ...u256(t.price));
    data.push(...u256(t.vaultBalance));
  }
  return poseidon(data);
}

export function snapshotHash(epoch: bigint, totalSupply: bigint, tokensHashValue: bigint) {
  return poseidon([epoch, ...u256(totalSupply), tokensHashValue]);
}

export const nullifierKeyHash = (key: bigint) => poseidon([NULLIFIER_KEY_TAG, key]);

/** Notes sorted by note id, the order the reporter requires. Rejects duplicates. */
export function sortNotes(input: NavReportInput): OpenedNote[] {
  const withIds = input.notes.map((n) => {
    const token = input.tokens[n.tokenIndex];
    if (!token) throw new Error("bad token index");
    return { id: noteId(n.channelKey, token.token, n.index), note: n };
  });
  withIds.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (let i = 1; i < withIds.length; i++) {
    if (withIds[i]!.id === withIds[i - 1]!.id) throw new Error("note counted twice");
  }
  return withIds.map((w) => w.note);
}

/** The reporter's seven output felts, computed here to check before proving. */
export function expectedOutput(input: NavReportInput, snapshot: SnapshotInfo): bigint[] {
  const totals = input.tokens.map((t) => t.vaultBalance);
  for (const note of input.notes) {
    totals[note.tokenIndex] = totals[note.tokenIndex]! + note.amount;
  }
  let nav = 0n;
  input.tokens.forEach((t, i) => (nav += mulDivDown(totals[i]!, t.price, t.scale)));
  return [
    input.vault,
    snapshot.epoch,
    snapshot.snapshotHash,
    ...u256(nav),
    holdingsCommitment(
      input.tokens.map((t, i) => ({ token: t.token, amount: totals[i]! })),
      input.holdingsSalt,
    ),
    nullifierKeyHash(input.ownerPrivateKey),
  ];
}

/**
 * The commitment a NAV report publishes to the vault's holdings per token. Revealing the amounts
 * and the salt lets anyone check them against the report; without the salt it reveals nothing.
 */
export function holdingsCommitment(holdings: { token: bigint; amount: bigint }[], salt: bigint) {
  const data: bigint[] = [BigInt(holdings.length)];
  for (const h of holdings) data.push(h.token, ...u256(h.amount));
  data.push(salt);
  return poseidon(data);
}

/**
 * The salt for one epoch's holdings commitment, derived from the vault's pool key. Nothing has to
 * be stored to open a commitment later: whoever holds the pool key can always rebuild the salt,
 * and nobody without it can guess the amounts.
 */
export function holdingsSaltFor(poolKey: bigint, vault: bigint, epoch: bigint): bigint {
  return poseidon([HOLDINGS_SALT_TAG, poolKey, vault, epoch]);
}

/** Serializes `NavReportInput` in Cairo Serde order: the calldata of `report_nav`. */
export function serializeNavReportInput(input: NavReportInput): string[] {
  const out: bigint[] = [input.vault, input.ownerPrivateKey, BigInt(input.tokens.length)];
  for (const t of input.tokens) {
    out.push(t.token, ...u256(t.scale), ...u256(t.price));
    out.push(...u256(t.vaultBalance));
  }
  const notes = sortNotes(input);
  out.push(BigInt(notes.length));
  for (const n of notes) out.push(n.sender, n.channelKey, BigInt(n.tokenIndex), BigInt(n.index));
  out.push(input.holdingsSalt);
  return out.map((v) => "0x" + v.toString(16));
}
