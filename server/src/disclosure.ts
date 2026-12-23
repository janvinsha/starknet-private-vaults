import { holdingsCommitment } from "./nav.js";
import { BPS, bpsOfUp, mulDivDown, sharesToAssets } from "./math.js";

/**
 * Selective disclosure for an auditor. Each proven NAV report publishes a commitment to the
 * vault's holdings per token, salted. The leader can hand an auditor the amounts and the salt for
 * any epoch; the auditor recomputes the commitment and compares it with the one on chain. Nothing
 * is revealed to anyone else, and a wrong amount cannot match.
 *
 * This sits beside the STRK20 viewing key, which the vault registers with the pool (a joint
 * `SetViewingKey`) and which the pool's auditor can use to read the vault's notes directly.
 */
export interface HoldingsDisclosure {
  vault: string;
  epoch: string;
  holdings: { token: string; amount: string }[];
  salt: string;
}

export function makeDisclosure(
  vault: bigint,
  epoch: bigint,
  holdings: { token: bigint; amount: bigint }[],
  salt: bigint,
): HoldingsDisclosure {
  return {
    vault: hex(vault),
    epoch: epoch.toString(),
    holdings: holdings.map((h) => ({ token: hex(h.token), amount: h.amount.toString() })),
    salt: hex(salt),
  };
}

/** Parses a disclosure a leader shared, rejecting anything malformed. */
export function parseDisclosure(json: string): HoldingsDisclosure {
  const d = JSON.parse(json) as HoldingsDisclosure;
  if (typeof d.vault !== "string" || typeof d.epoch !== "string" || typeof d.salt !== "string")
    throw new Error("not a holdings disclosure");
  if (!Array.isArray(d.holdings) || d.holdings.length === 0) throw new Error("no holdings");
  for (const h of d.holdings) {
    if (typeof h.token !== "string" || typeof h.amount !== "string") throw new Error("bad holding");
    if (BigInt(h.amount) < 0n) throw new Error("bad holding");
  }
  BigInt(d.vault);
  BigInt(d.epoch);
  BigInt(d.salt);
  return d;
}

/** True when the disclosed amounts are exactly what the epoch's NAV report committed to. */
export function verifyDisclosure(d: HoldingsDisclosure, onchainCommitment: bigint): boolean {
  const commitment = holdingsCommitment(
    d.holdings.map((h) => ({ token: BigInt(h.token), amount: BigInt(h.amount) })),
    BigInt(d.salt),
  );
  return commitment === onchainCommitment;
}

// ---- Depositor statements ----

export interface ProvenCheckpoint {
  epoch: bigint;
  timestamp: bigint;
  nav: bigint;
  totalSupply: bigint;
}

export interface Statement {
  shares: bigint;
  /** What the shares would redeem for at the latest proven NAV, after the exit fee. */
  value: bigint;
  /** Share value at each proven checkpoint, for one whole share (10^shareDecimals). */
  history: { epoch: bigint; timestamp: bigint; sharePrice: bigint }[];
  /** Change in share price from the first to the latest checkpoint, in bps (may be negative). */
  returnBps: bigint;
}

/**
 * A depositor's statement, built only from public, proven data: their share balance and the
 * vault's proven NAV checkpoints. It reveals nothing about what the vault holds.
 */
export function depositorStatement(
  shares: bigint,
  checkpoints: ProvenCheckpoint[],
  exitFeeBps: number,
  shareDecimals: number,
): Statement {
  if (checkpoints.length === 0) throw new Error("no proven NAV yet");
  const one = 10n ** BigInt(shareDecimals);
  const history = checkpoints.map((c) => ({
    epoch: c.epoch,
    timestamp: c.timestamp,
    sharePrice: sharesToAssets(one, c.nav, c.totalSupply),
  }));
  const latest = checkpoints[checkpoints.length - 1]!;
  const fee = bpsOfUp(shares, exitFeeBps);
  const value = sharesToAssets(shares - fee, latest.nav, latest.totalSupply);
  const first = history[0]!.sharePrice;
  const last = history[history.length - 1]!.sharePrice;
  const returnBps = first === 0n ? 0n : mulDivDown(last, BPS, first) - BPS;
  return { shares, value, history, returnBps };
}

function hex(v: bigint) {
  return "0x" + v.toString(16);
}
