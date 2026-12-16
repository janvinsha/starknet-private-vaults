import { byteArray } from "starknet";
import { describe, expect, it } from "vitest";
import {
  decodeShortString,
  FeltReader,
  PrivateVaultClient,
  readCheckpoint,
  readTrackRecord,
  readWithdrawal,
  returnBps,
} from "./private-vault-client";
import {
  APP_ID,
  STRK20_CONTRACTS,
  parseShadowAccounts,
  privateDepositActions,
  reshieldActions,
  supportsStrk20,
} from "./strk20";

const U128 = 1n << 128n;

describe("decoders", () => {
  it("reads a checkpoint", () => {
    const felts = ["0x2", "0x64", "0x5", "0x0", "0x7", "0x0", (U128 + 1n).toString(), "0x0", "0xaa", "0xbb"];
    const cp = readCheckpoint(new FeltReader(felts));
    expect(cp.epoch).toBe(2n);
    expect(cp.nav).toBe(5n);
    expect(cp.totalSupply).toBe(7n);
    expect(cp.sharePriceWad).toBe(U128 + 1n);
    expect(cp.proofBlock).toBe(0xbbn);
  });

  it("reads a track record", () => {
    const tr = readTrackRecord(
      new FeltReader(["0x3", "0xa", "0x0", "0xb", "0x0", "0xc", "0x0", "0x64", "0x1f4"]),
    );
    expect(tr).toMatchObject({
      checkpoints: 3n,
      latestSharePriceWad: 11n,
      drawdownBps: 100,
      maxDrawdownBps: 500,
    });
  });

  it("reads a withdrawal", () => {
    const w = readWithdrawal(new FeltReader(["0x1", "0x2", "0x9", "0x0", "0x10", "0x1"]));
    expect(w.status).toBe("pending");
    expect(w.shares).toBe(9n);
  });

  it("throws on short responses", () => {
    expect(() => readCheckpoint(new FeltReader(["0x1"]))).toThrow("too short");
  });

  it("computes returns", () => {
    expect(returnBps(100n, 110n)).toBe(1_000);
    expect(returnBps(100n, 90n)).toBe(-1_000);
    expect(returnBps(0n, 1n)).toBe(0);
  });
});

describe("calls", () => {
  const client = new PrivateVaultClient("0xabc", {} as never);
  it("approves then deposits", () => {
    const calls = client.depositCalls("0x1", 5n, "0x2", 3n);
    expect(calls.map((c) => c.entrypoint)).toEqual(["approve", "deposit"]);
    expect(calls[1]!.calldata).toEqual(["0x5", "0x0", "0x2", "0x3", "0x0"]);
  });
});

describe("STRK20", () => {
  it("detects wallet support", () => {
    expect(supportsStrk20({})).toBe(false);
    expect(
      supportsStrk20({
        strk20Balances() {},
        strk20ShadowAccountCommitment() {},
        strk20InvokeTransaction() {},
      }),
    ).toBe(true);
  });

  it("deposits through the shadow account in one transaction", () => {
    const actions = privateDepositActions("0x1", 5n, "0x9", (receiver) =>
      new PrivateVaultClient("0xabc", {} as never).depositCalls("0x1", 5n, receiver, 0n),
    );
    expect(actions[0]).toEqual({ type: "withdraw", token: "0x1", amount: "0x5", recipient: "0x9" });
    const invoke = actions[1]!;
    expect(invoke.type).toBe("shadow_account_invoke");
    if (invoke.type !== "shadow_account_invoke") return;
    expect(invoke.dapp_name).toBe(APP_ID);
    expect(invoke.calls.map((c) => c.entrypoint)).toEqual(["approve", "deposit"]);
    expect(invoke.calls[1]!.calldata).toEqual(["0x5", "0x0", "0x9", "0x0", "0x0"]);
    expect(() => privateDepositActions("0x1", 0n, "0x9", () => [])).toThrow();
  });

  it("re-shields into an open note", () => {
    const actions = reshieldActions("0x1", "0x2", "0xabc");
    expect(actions[0]).toEqual({ type: "transfer", token: "0x1", amount: "OPEN", recipient: "0x2" });
    expect(actions[1]!.type).toBe("shadow_account_invoke");
  });

  it("reads the shadow account address", () => {
    const info = parseShadowAccounts(["0x1", "0x0", "0x1234", "0x0"]);
    expect(BigInt(info.address)).toBe(0x1234n);
    expect(info.deployed).toBe(false);
    expect(() => parseShadowAccounts(["0x0"])).toThrow();
  });

  it("knows the Sepolia pool", () => {
    expect(BigInt(STRK20_CONTRACTS.sepolia.pool)).toBe(
      0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91n,
    );
  });
});

describe("decodeShortString", () => {
  it("reads a short string felt", () => {
    expect(decodeShortString("0x7455534443")).toBe("tUSDC");
  });
});

describe("FeltReader.text", () => {
  it("reads a ByteArray longer than one word", () => {
    const long = "Private Copy Vault USDC, the first one";
    const encoded = byteArray.byteArrayFromString(long);
    const felts = [
      String(encoded.data.length),
      ...encoded.data.map(String),
      String(encoded.pending_word),
      String(encoded.pending_word_len),
    ];
    expect(new FeltReader(felts).text()).toBe(long);
  });
});
