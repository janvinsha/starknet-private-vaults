import type { ProviderInterface } from "starknet";
import { describe, expect, it } from "vitest";

import { FeltReader, U128 } from "./felt";
import { VaultClient, readCheckpoint, readGuards, readWithdrawal } from "./vault";

const VAULT = "0xa017";
const hex = (n: bigint | number) => "0x" + BigInt(n).toString(16);

/** A provider that answers each entrypoint from a table, like a node would. */
function fakeProvider(
  answers: Record<string, (calldata: string[]) => (bigint | number)[]>,
): ProviderInterface {
  return {
    callContract: async ({ entrypoint, calldata }: { entrypoint: string; calldata?: string[] }) => {
      const answer = answers[entrypoint];
      if (!answer) throw new Error(`unexpected call ${entrypoint}`);
      return answer((calldata ?? []).map(String)).map(hex);
    },
  } as unknown as ProviderInterface;
}

describe("vault readers", () => {
  it("reads the 13 guard felts in Serde order", () => {
    const g = readGuards(
      new FeltReader(
        ["86400", "3600", "2000", "500", "50", "5", "1", "0", "0", "259200", "172800", "5000", "100"].map(
          (x) => hex(BigInt(x)),
        ),
      ),
    );
    expect(g.vaultDepositCap).toBe(5n + U128);
    expect(g.lossStopBps).toBe(2_000);
    expect(g.maxSlippageBps).toBe(100);
  });

  it("reads a checkpoint", () => {
    const c = readCheckpoint(new FeltReader([3, 100, 50, 0, 40, 0, 7, 0, 0xc0, 99].map(hex)));
    expect(c).toMatchObject({ epoch: 3n, nav: 50n, totalSupply: 40n, sharePriceWad: 7n, proofBlock: 99n });
    expect(BigInt(c.holdingsCommitment)).toBe(0xc0n);
  });

  it("reads withdrawal statuses", () => {
    expect(readWithdrawal(4n, new FeltReader([1, 2, 9, 0, 100, 1].map(hex))).status).toBe("pending");
    expect(readWithdrawal(4n, new FeltReader([1, 2, 9, 0, 100, 3].map(hex))).status).toBe("cancelled");
  });
});

describe("VaultClient", () => {
  it("pages through every checkpoint", async () => {
    const checkpoint = (i: number) => [i, i * 10, 1000 + i, 0, 1000, 0, 10n ** 18n, 0, 0xc, 5];
    const client = new VaultClient(
      VAULT,
      fakeProvider({
        checkpoint_count: () => [150],
        checkpoints: ([from, count]) => {
          const ids = Array.from({ length: Number(count) }, (_, k) => Number(from) + k + 1);
          return [ids.length, ...ids.flatMap(checkpoint)];
        },
      }),
    );
    const all = await client.checkpoints();
    expect(all).toHaveLength(150);
    expect(all[0]!.epoch).toBe(1n);
    expect(all[149]!.epoch).toBe(150n);
  });

  it("finds only the wallet's withdrawals, newest first", async () => {
    const owners = [0xaan, 0xbbn, 0xaan];
    const client = new VaultClient(
      VAULT,
      fakeProvider({ withdrawal: ([id]) => [owners[Number(id)]!, 0xaan, 5, 0, 100, 1] }),
    );
    const mine = await client.withdrawalsOf("0xaa", 3n);
    expect(mine.map((w) => w.id)).toEqual([2n, 0n]);
  });

  it("lists the pending queue oldest first", async () => {
    const statuses = [1, 2, 1, 3];
    const client = new VaultClient(
      VAULT,
      fakeProvider({ withdrawal: ([id]) => [0xaan, 0xaan, 5, 0, 100, statuses[Number(id)]!] }),
    );
    const queue = await client.pendingWithdrawals(4n);
    expect(queue.map((w) => w.id)).toEqual([0n, 2n]);
  });

  it("builds deposit calls with an approval first", () => {
    const client = new VaultClient(VAULT, fakeProvider({}));
    const [approve, deposit] = client.depositCalls("0x1", 300n, "0xbeef", 290n);
    expect(approve!.entrypoint).toBe("approve");
    expect(approve!.calldata).toEqual([client.address, "0x12c", "0x0"]);
    expect(deposit!.entrypoint).toBe("deposit");
    expect(deposit!.calldata).toEqual(["0x12c", "0x0", "0xbeef", "0x122", "0x0"]);
    expect(client.leaderStakeCalls("0x1", 300n, 1n)[1]!.entrypoint).toBe("deposit_leader_stake");
  });

  it("checks a payout the way fulfill_withdrawal does", async () => {
    const answers = (cpTime: number, balance: number) =>
      fakeProvider({
        preview_withdrawal: () => [1000, 0],
        checkpoint_count: () => [2],
        is_nav_fresh: () => [1],
        latest_checkpoint: () => [2, cpTime, 5000, 0, 5000, 0, 1, 0, 0xc, 9],
        balance_of: () => [balance, 0],
      });
    const w = readWithdrawal(0n, new FeltReader([1, 1, 900, 0, 100, 1].map(hex)));
    const ok = await new VaultClient(VAULT, answers(150, 2000)).payoutCheck(w, "0xa55e7", 50);
    expect(ok).toEqual({ owed: 1000n, pay: 1002n, blocker: null });
    const early = await new VaultClient(VAULT, answers(50, 2000)).payoutCheck(w, "0xa55e7", 50);
    expect(early.blocker).toBe("Waiting for a NAV posted after your request.");
    const shielded = await new VaultClient(VAULT, answers(150, 10)).payoutCheck(w, "0xa55e7", 50);
    expect(shielded.blocker).toMatch(/still in the pool/);
  });

  it("builds the self-serve payout call", () => {
    const call = new VaultClient(VAULT, fakeProvider({})).fulfillCall(3n, "0xa55e7", 1002n);
    expect(call.entrypoint).toBe("fulfill_withdrawal");
    expect(call.calldata).toEqual(["0x3", "0x1", "0xa55e7", "0x3ea", "0x0"]);
  });
});
