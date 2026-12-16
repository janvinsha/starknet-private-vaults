import { hash, num, type Call, type ProviderInterface } from "starknet";

import type { PrivateDeployment } from "@/lib/deployment";
import {
  FeltReader,
  type FeeConfig,
  type Guards,
  type NavReport,
  type NavSnapshot,
  type NumberedWithdrawal,
  type PrivateVaultClient,
} from "@/lib/private-vault-client";

/**
 * The guardian's side of a test checkpoint, for a deployment whose privacy pool and NAV verifier
 * are test stand-ins. It runs the same steps a real checkpoint does (snapshot, NAV report checked
 * against a proof fact, payouts at the proven NAV), but the "proof" is a fact the guardian
 * registers in the test registry. With the real verifier this panel does not apply.
 */

export const VIRTUAL_SHARES = 1_000n;
const BPS = 10_000n;
const U128 = 1n << 128n;

const poseidon = (...values: (bigint | string)[]): string =>
  num.toHex64(hash.computePoseidonHashOnElements(values.map((v) => BigInt(v))));

const ascii = (text: string): bigint =>
  BigInt(
    `0x${Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, "0")).join("")}`,
  );

/** Test pool root for an epoch, the same one the deploy script used. */
export function testPoolRoot(epoch: bigint): string {
  return poseidon(ascii("PV_TEST_ROOT"), epoch);
}

/** Test holdings commitment for an epoch, the same one the deploy script used. */
export function testHoldingsCommitment(epoch: bigint): string {
  return poseidon(ascii("PV_TEST_HOLDINGS"), epoch);
}

/** The NAV report for a test checkpoint: test pool root and holdings commitment for the epoch. */
export function testReport(epoch: bigint, nav: bigint): NavReport {
  return { epoch, poolRoot: testPoolRoot(epoch), nav, holdingsCommitment: testHoldingsCommitment(epoch) };
}

/** The fact a registry records for `programHash` producing `output`. Matches `nav_hash::fact`. */
export function navFact(programHash: string, output: string[]): string {
  return poseidon(programHash, poseidon(...output));
}

export function mulDivUp(x: bigint, y: bigint, d: bigint): bigint {
  return (x * y + d - 1n) / d;
}

/** Assets owed for `shares` at a checkpoint. Matches `math::shares_to_assets`. */
export function sharesToAssets(shares: bigint, nav: bigint, supply: bigint): bigint {
  return (shares * (nav + 1n)) / (supply + VIRTUAL_SHARES);
}

/** What `fulfill_withdrawal` will require for a request, net of the exit fee. */
export function owedFor(shares: bigint, fees: FeeConfig, nav: bigint, supply: bigint): bigint {
  const exitFeeShares = mulDivUp(shares, BigInt(fees.exitFeeBps), BPS);
  return sharesToAssets(shares - exitFeeShares, nav, supply);
}

export type CheckpointStep =
  { kind: "snapshot"; readyAt: number } | { kind: "prove"; epoch: bigint; snapshotAt: number };

/** Which step comes next: a new snapshot, or the proof for one already taken. */
export function nextStep(snapshot: NavSnapshot, provenEpoch: bigint, guards: Guards): CheckpointStep {
  if (snapshot.epoch === 0n) return { kind: "snapshot", readyAt: 0 };
  if (snapshot.epoch === provenEpoch) {
    return { kind: "snapshot", readyAt: Number(snapshot.timestamp + guards.minEpochInterval) };
  }
  return { kind: "prove", epoch: snapshot.epoch, snapshotAt: Number(snapshot.timestamp) };
}

async function balanceOf(provider: ProviderInterface, token: string, owner: string): Promise<bigint> {
  const result = await provider.callContract({
    contractAddress: token,
    entrypoint: "balance_of",
    calldata: [owner],
  });
  return new FeltReader(result).u256();
}

async function quote(
  provider: ProviderInterface,
  oracle: string,
  token: string,
  amount: bigint,
  quoteToken: string,
): Promise<bigint> {
  if (amount === 0n || BigInt(token) === BigInt(quoteToken)) return amount;
  const result = await provider.callContract({
    contractAddress: oracle,
    entrypoint: "quote",
    calldata: [token, num.toHex(amount % U128), num.toHex(amount / U128), quoteToken],
  });
  return new FeltReader(result).u256();
}

/**
 * Value of the vault's public holdings in the base asset: every tracked token held by the vault
 * and by its trading account, priced by the vault's oracle. With the test pool nothing is held in
 * notes, so this is the whole NAV.
 */
export async function publicNav(
  provider: ProviderInterface,
  vault: PrivateVaultClient,
  asset: string,
): Promise<bigint> {
  const [tokens, account, oracle] = await Promise.all([
    vault.trackedTokens(),
    vault.vaultAccount(),
    vault.priceOracle(),
  ]);
  const values = await Promise.all(
    tokens.map(async (token) => {
      const [inVault, inAccount] = await Promise.all([
        balanceOf(provider, token, vault.vaultAddress),
        balanceOf(provider, token, account),
      ]);
      return quote(provider, oracle, token, inVault + inAccount, asset);
    }),
  );
  return values.reduce((sum, value) => sum + value, 0n);
}

export type ProvePlan = {
  report: NavReport;
  calls: Call[];
  paid: { id: bigint; owed: bigint }[];
  /** Pending requests left for a later checkpoint, with the reason. */
  skipped: { id: bigint; reason: string }[];
};

/**
 * Builds the calls that prove the latest snapshot's NAV with a test fact and pay every pending
 * request made before that snapshot, in the base asset, from the vault's public balance.
 */
export function planProve(input: {
  deployment: PrivateDeployment;
  vault: PrivateVaultClient;
  asset: string;
  snapshot: NavSnapshot;
  nav: bigint;
  programHash: string;
  expectedOutput: string[];
  fees: FeeConfig;
  pending: NumberedWithdrawal[];
  vaultAssetBalance: bigint;
}): ProvePlan {
  const { deployment, vault, asset, snapshot, nav, fees } = input;
  const report = testReport(snapshot.epoch, nav);
  const fact = navFact(input.programHash, input.expectedOutput);
  const calls: Call[] = [
    { contractAddress: deployment.contracts.pool, entrypoint: "add_root", calldata: [report.poolRoot] },
    { contractAddress: deployment.contracts.registry, entrypoint: "register_fact", calldata: [fact] },
    vault.submitNavCall(report),
  ];

  const paid: ProvePlan["paid"] = [];
  const skipped: ProvePlan["skipped"] = [];
  let left = input.vaultAssetBalance;
  // Oldest first, so earlier requests are paid first when cash is short.
  for (const request of [...input.pending].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (request.status !== "pending") continue;
    if (request.requestedAt > snapshot.timestamp) {
      skipped.push({ id: request.id, reason: "made after this snapshot; paid at the next one" });
      continue;
    }
    const owed = owedFor(request.shares, fees, nav, snapshot.totalSupply);
    if (owed > left) {
      skipped.push({ id: request.id, reason: "not enough public USDC in the vault" });
      continue;
    }
    left -= owed;
    paid.push({ id: request.id, owed });
    calls.push(vault.fulfillWithdrawalCall(request.id, [{ token: asset, amount: owed }]));
  }
  return { report, calls, paid, skipped };
}
