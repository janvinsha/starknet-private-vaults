import { RpcProvider } from "starknet";
import { describe, expect, it } from "vitest";

import { toAddress, toBigInt, VaultClient } from "@/lib/vault-client";

const VAULT = "0x1";
const ASSET = "0x2";
const USER = "0x3";
const WETH = "0x4";
const TWO_128 = 1n << 128n;

// Building calls needs no network access, so the provider is never contacted.
const client = new VaultClient(VAULT, new RpcProvider({ nodeUrl: "http://127.0.0.1:1" }));

describe("depositCalls", () => {
  it("approves then deposits when the allowance is short", () => {
    const calls = client.depositCalls(ASSET, 1_000n, USER, 990n, 0n);
    expect(calls.map((call) => [call.contractAddress, call.entrypoint])).toEqual([
      [toAddress(ASSET), "approve"],
      [toAddress(VAULT), "deposit"],
    ]);
    expect(calls[0]?.calldata).toEqual([BigInt(VAULT).toString(), "1000", "0"]);
    expect(calls[1]?.calldata).toEqual(["1000", "0", BigInt(USER).toString(), "990", "0"]);
  });

  it("skips the approval when the allowance already covers it", () => {
    const calls = client.depositCalls(ASSET, 1_000n, USER, 990n, 1_000n);
    expect(calls.map((call) => call.entrypoint)).toEqual(["deposit"]);
  });

  it("splits large amounts into u256 low and high words", () => {
    const [, deposit] = client.depositCalls(ASSET, TWO_128 + 5n, USER, 0n, 0n);
    expect(deposit?.calldata).toEqual(["5", "1", BigInt(USER).toString(), "0", "0"]);
  });
});

describe("redeemCall and swapCall", () => {
  it("encodes a test mint", () => {
    const call = client.testMintCall(ASSET, USER, 1_000n);
    expect([call.contractAddress, call.entrypoint]).toEqual([toAddress(ASSET), "mint"]);
    expect(call.calldata).toEqual([BigInt(USER).toString(), "1000", "0"]);
  });

  it("encodes a redemption", () => {
    expect(client.redeemCall(42n, USER).calldata).toEqual(["42", "0", BigInt(USER).toString()]);
  });

  it("encodes a swap with an empty route", () => {
    const call = client.swapCall(ASSET, WETH, 500n, 400n);
    expect(call.entrypoint).toBe("execute_swap");
    expect(call.calldata).toEqual([
      BigInt(ASSET).toString(),
      BigInt(WETH).toString(),
      "500",
      "0",
      "400",
      "0",
      "0",
    ]);
  });
});

describe("normalizers", () => {
  it("pads addresses to 64 hex digits", () => {
    expect(toAddress("0x2")).toBe(`0x${"0".repeat(63)}2`);
  });
  it("reads u256 values in every shape the ABI returns", () => {
    expect(toBigInt(7n)).toBe(7n);
    expect(toBigInt(7)).toBe(7n);
    expect(toBigInt({ low: 1n, high: 1n })).toBe(TWO_128 + 1n);
  });
});
