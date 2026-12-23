import { RpcProvider } from "starknet";
import type { OnchainGuards } from "./types.js";

/** Decodes the vault's `guards()` return value (Cairo Serde of `Guards`). */
export function decodeGuards(felts: bigint[]): OnchainGuards {
  if (felts.length !== 13) throw new Error("unexpected guards layout");
  const f = (i: number) => felts[i]!;
  const u256 = (i: number) => f(i) + (f(i + 1) << 128n);
  return {
    maxNavAge: f(0),
    minEpochInterval: f(1),
    lossStopBps: Number(f(2)),
    minLeaderStakeBps: Number(f(3)),
    payoutToleranceBps: Number(f(4)),
    vaultDepositCap: u256(5),
    depositorCap: u256(7),
    escapeDelay: f(9),
    escapeUnshieldWindow: f(10),
    maxTradeBps: Number(f(11)),
    maxSlippageBps: Number(f(12)),
  };
}

/** Reads the guards the vault was created with; they never change. */
export async function readGuards(rpcUrl: string, vault: bigint): Promise<OnchainGuards> {
  const provider = new RpcProvider({ nodeUrl: rpcUrl });
  const result = await provider.callContract({
    contractAddress: "0x" + vault.toString(16),
    entrypoint: "guards",
    calldata: [],
  });
  return decodeGuards(result.map((x) => BigInt(x)));
}
