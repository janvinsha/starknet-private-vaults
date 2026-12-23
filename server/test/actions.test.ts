import { describe, expect, it } from "vitest";
import {
  guardedCalls,
  hashActions,
  invokeData,
  poolCalldata,
  serializeAction,
  testRouterRoute,
  tradeActions,
  type TradeActionsInput,
} from "../src/actions.js";

const DAPP = 0x5645494c46554e44n; // 'VEILFUND'

export const vectorTrade: TradeActionsInput = {
  vault: 0xa017n,
  vaultPublicKey: 0x1234n,
  anonymizer: 0xa1n,
  dapp: DAPP,
  nonce: 7n,
  shadow: 0x5badn,
  note: { channelKey: 0xc4n, token: 0x1n, index: 0, amount: 10_000_000_000n },
  amountIn: 3_000_000_000n,
  tokenOut: 0x7e7an,
  outNoteId: 0xabcn,
  outIndex: 1,
  changeIndex: 2,
  changeSalt: 77n,
  calls: guardedCalls(
    0x6an,
    0x1n,
    0x7e7an,
    995n * 10n ** 15n,
    testRouterRoute(0xden, 0x1n, 0x7e7an, 3_000_000_000n, 995n * 10n ** 15n),
  ),
  random: 0x54n,
};

describe("pool actions", () => {
  it("serialize in Cairo Serde order", () => {
    expect(serializeAction({ kind: "SetViewingKey", random: 9n })).toEqual([0n, 9n]);
    expect(serializeAction({ kind: "Deposit", token: 1n, amount: 5n })).toEqual([5n, 1n, 5n]);
    expect(
      serializeAction({ kind: "ComputeAndInvoke", contract: 2n, computeData: [3n], invokeData: [] }),
    ).toEqual([9n, 2n, 1n, 3n, 0n]);
    expect(invokeData([], [{ noteId: 1n, token: 2n, collect: { kind: "Exact", amount: 4n } }])).toEqual(
      [0n, 1n, 1n, 2n, 2n, 4n],
    );
  });

  it("refuse amounts that do not fit", () => {
    expect(() => serializeAction({ kind: "Deposit", token: 1n, amount: 1n << 128n })).toThrow();
    expect(() => tradeActions({ ...vectorTrade, amountIn: 20_000_000_000n })).toThrow();
  });

  it("keep change in a new note only when needed", () => {
    expect(tradeActions(vectorTrade)).toHaveLength(5);
    expect(tradeActions({ ...vectorTrade, amountIn: vectorTrade.note.amount })).toHaveLength(4);
  });

  it("put the vault and key ahead of the actions in the pool call", () => {
    const calldata = poolCalldata(0xa017n, 0x5eedn, tradeActions(vectorTrade));
    expect(calldata.slice(0, 3)).toEqual([0xa017n, 0x5eedn, 5n]);
  });

  it("hash a trade the way the vault does", () => {
    // The same trade is built in tests/test_strk20_vectors.cairo.
    expect("0x" + hashActions(tradeActions(vectorTrade)).toString(16)).toBe(
      "0x24a545f7da083c70153adb1f4482ff7f1ac06f7368a1f5f791c961dd8075730",
    );
  });
});
