import { hash } from "starknet";

import { U128 } from "./felt";
import type { Checkpoint } from "./vault";

/**
 * Viewing-key disclosures, matching `server/src/disclosure.ts` and `nav_hash::holdings_commitment`.
 *
 * Every proven NAV commits to the vault's holdings per token with a salt. A leader can hand an
 * auditor the amounts and salt for one epoch; the auditor checks them here against the
 * commitment on chain. Nobody else learns anything, and a wrong amount cannot match.
 */
export type HoldingsDisclosure = {
  vault: string;
  epoch: string;
  holdings: { token: string; amount: string }[];
  salt: string;
};

/** `poseidon(n, token_0, amount_0.low, amount_0.high, ..., salt)`. */
export function holdingsCommitment(holdings: { token: bigint; amount: bigint }[], salt: bigint): bigint {
  const data: bigint[] = [BigInt(holdings.length)];
  for (const h of holdings) data.push(h.token, h.amount % U128, h.amount / U128);
  data.push(salt);
  return BigInt(hash.computePoseidonHashOnElements(data));
}

const isHexOrDecimal = (v: unknown): v is string =>
  typeof v === "string" && /^(0x[0-9a-fA-F]+|\d+)$/.test(v.trim());

/** Parses a disclosure a leader shared, rejecting anything malformed. */
export function parseDisclosure(text: string): HoldingsDisclosure {
  let d: Partial<HoldingsDisclosure>;
  try {
    d = JSON.parse(text) as Partial<HoldingsDisclosure>;
  } catch {
    throw new Error("This is not valid JSON.");
  }
  if (!isHexOrDecimal(d.vault) || !isHexOrDecimal(d.epoch) || !isHexOrDecimal(d.salt)) {
    throw new Error("A disclosure needs vault, epoch and salt.");
  }
  if (!Array.isArray(d.holdings) || d.holdings.length === 0)
    throw new Error("The disclosure lists no holdings.");
  for (const h of d.holdings) {
    if (!h || !isHexOrDecimal(h.token) || !isHexOrDecimal(h.amount))
      throw new Error("Each holding needs a token and an amount.");
  }
  return d as HoldingsDisclosure;
}

export type DisclosureCheck =
  { ok: true; checkpoint: Checkpoint } | { ok: false; reason: "wrong-vault" | "no-checkpoint" | "mismatch" };

/** Checks a disclosure against the vault's proven checkpoints. */
export function checkDisclosure(
  d: HoldingsDisclosure,
  vault: string,
  checkpoints: Checkpoint[],
): DisclosureCheck {
  if (BigInt(d.vault) !== BigInt(vault)) return { ok: false, reason: "wrong-vault" };
  const checkpoint = checkpoints.find((c) => c.epoch === BigInt(d.epoch));
  if (!checkpoint) return { ok: false, reason: "no-checkpoint" };
  const commitment = holdingsCommitment(
    d.holdings.map((h) => ({ token: BigInt(h.token), amount: BigInt(h.amount) })),
    BigInt(d.salt),
  );
  return commitment === BigInt(checkpoint.holdingsCommitment)
    ? { ok: true, checkpoint }
    : { ok: false, reason: "mismatch" };
}
