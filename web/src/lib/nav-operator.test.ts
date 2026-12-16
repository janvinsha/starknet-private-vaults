import { hash, num, type ProviderInterface } from "starknet";
import { describe, expect, it } from "vitest";

import { DEPLOYMENT } from "@/lib/deployment";
import {
  navFact,
  nextStep,
  owedFor,
  planProve,
  sharesToAssets,
  testHoldingsCommitment,
  testPoolRoot,
} from "@/lib/nav-operator";
import { PrivateVaultClient, type Guards, type NumberedWithdrawal } from "@/lib/private-vault-client";

const pos = (...xs: bigint[]) => BigInt(hash.computePoseidonHashOnElements(xs));
const str = (s: string) => BigInt(`0x${Buffer.from(s, "latin1").toString("hex")}`);

const guards: Guards = {
  maxNavAge: 86_400n,
  minEpochInterval: 60n,
  lossStopBps: 2000,
  minLeaderStakeBps: 500,
  payoutToleranceBps: 50,
  vaultDepositCap: 0n,
  depositorCap: 0n,
  escapeDelay: 259_200n,
  escapeUnshieldWindow: 172_800n,
};
const snapshot = (epoch: bigint, timestamp: bigint, totalSupply = 0n) => ({
  epoch,
  timestamp,
  blockNumber: 1n,
  totalSupply,
  tokensHash: "0x0",
  snapshotHash: "0x0",
});

describe("test checkpoint hashes", () => {
  // The deploy script that ran on Sepolia built these the same way; the vault accepted them.
  it("matches the deploy script's root, holdings commitment and fact", () => {
    expect(BigInt(testPoolRoot(2n))).toBe(pos(str("PV_TEST_ROOT"), 2n));
    expect(BigInt(testHoldingsCommitment(2n))).toBe(pos(str("PV_TEST_HOLDINGS"), 2n));
    const program = str("PV_TEST_NAV_PROGRAM");
    const output = [2n, 5n, 7n, 1_100_000_000n, 0n, 9n, 11n];
    expect(
      BigInt(
        navFact(
          num.toHex(program),
          output.map((x) => num.toHex(x)),
        ),
      ),
    ).toBe(pos(program, pos(...output)));
  });
});

describe("payout math", () => {
  it("matches the vault's shares_to_assets with its virtual offsets", () => {
    // Values from the Sepolia deploy: 1,100 USDC NAV, 1,100,000,000,000 shares, 500,000,000,000 out.
    const owed = sharesToAssets(500n * 10n ** 9n, 1_100n * 10n ** 6n, 1_100n * 10n ** 9n);
    expect(owed).toBe((500n * 10n ** 9n * (1_100n * 10n ** 6n + 1n)) / (1_100n * 10n ** 9n + 1_000n));
    expect(owed).toBe(500_000_000n);
  });

  it("takes the exit fee in shares, rounded up", () => {
    const fees = { entryFeeBps: 0, exitFeeBps: 100, managementFeeBps: 0 };
    expect(owedFor(1_001n, fees, 999n, 9_000n)).toBe(sharesToAssets(1_001n - 11n, 999n, 9_000n));
  });
});

describe("nextStep", () => {
  it("snapshots first, then waits out the epoch interval", () => {
    expect(nextStep(snapshot(0n, 0n), 0n, guards)).toEqual({ kind: "snapshot", readyAt: 0 });
    expect(nextStep(snapshot(2n, 1_000n), 2n, guards)).toEqual({ kind: "snapshot", readyAt: 1_060 });
  });

  it("proves a snapshot that has no proof yet", () => {
    expect(nextStep(snapshot(3n, 2_000n), 2n, guards)).toEqual({
      kind: "prove",
      epoch: 3n,
      snapshotAt: 2_000,
    });
  });
});

describe("planProve", () => {
  const vault = new PrivateVaultClient(DEPLOYMENT.contracts.vault, {} as ProviderInterface);
  const request = (id: bigint, shares: bigint, requestedAt: bigint): NumberedWithdrawal => ({
    id,
    owner: "0x1",
    receiver: "0x1",
    shares,
    requestedAt,
    status: "pending",
  });

  it("registers the fact, submits the NAV and pays requests made before the snapshot", () => {
    const plan = planProve({
      deployment: DEPLOYMENT,
      vault,
      asset: DEPLOYMENT.contracts.usdc,
      snapshot: snapshot(3n, 5_000n, 1_100n * 10n ** 9n),
      nav: 1_100n * 10n ** 6n,
      programHash: "0x5",
      expectedOutput: ["0x3", "0x9"],
      fees: { entryFeeBps: 0, exitFeeBps: 0, managementFeeBps: 0 },
      pending: [request(1n, 500n * 10n ** 9n, 4_000n), request(2n, 10n ** 9n, 6_000n)],
      vaultAssetBalance: 1_100n * 10n ** 6n,
    });

    expect(plan.calls.map((c) => c.entrypoint)).toEqual([
      "add_root",
      "register_fact",
      "submit_nav",
      "fulfill_withdrawal",
    ]);
    expect(plan.calls[0]!.contractAddress).toBe(DEPLOYMENT.contracts.pool);
    expect(plan.calls[1]!.calldata).toEqual([navFact("0x5", ["0x3", "0x9"])]);
    // submit_nav(NavReport { epoch, pool_root, nav: u256, holdings_commitment })
    expect(plan.calls[2]!.calldata).toEqual([
      "0x3",
      testPoolRoot(3n),
      num.toHex(1_100n * 10n ** 6n),
      "0x0",
      testHoldingsCommitment(3n),
    ]);
    // fulfill_withdrawal(request_id, payouts: Span<TokenAmount>)
    expect(plan.calls[3]!.calldata).toEqual([
      "0x1",
      "0x1",
      DEPLOYMENT.contracts.usdc,
      num.toHex(500_000_000n),
      "0x0",
    ]);
    expect(plan.paid).toEqual([{ id: 1n, owed: 500_000_000n }]);
    expect(plan.skipped.map((s) => s.id)).toEqual([2n]);
  });

  it("leaves a request for later when the vault cannot cover it", () => {
    const plan = planProve({
      deployment: DEPLOYMENT,
      vault,
      asset: DEPLOYMENT.contracts.usdc,
      snapshot: snapshot(3n, 5_000n, 1_000n),
      nav: 1_000n,
      programHash: "0x5",
      expectedOutput: [],
      fees: { entryFeeBps: 0, exitFeeBps: 0, managementFeeBps: 0 },
      pending: [request(1n, 1_000n, 1n)],
      vaultAssetBalance: 10n,
    });
    expect(plan.paid).toEqual([]);
    expect(plan.calls).toHaveLength(3);
  });
});
