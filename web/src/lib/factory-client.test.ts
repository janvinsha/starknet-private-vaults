import { RpcProvider, hash } from "starknet";
import { describe, expect, it } from "vitest";

import { FactoryClient, validateTerms, type VaultTerms } from "@/lib/factory-client";
import { toAddress } from "@/lib/vault-client";

const FACTORY = "0xf";
const client = new FactoryClient(FACTORY, new RpcProvider({ nodeUrl: "http://127.0.0.1:1" }));

const TERMS: VaultTerms = {
  name: "Blue chips",
  symbol: "vBLUE",
  fees: { entryFeeBps: 50, exitFeeBps: 25, managementFeeBps: 200 },
  maxSlippageBps: 100,
};

describe("validateTerms", () => {
  it("accepts terms inside the contract's caps", () => {
    expect(validateTerms(TERMS)).toEqual([]);
  });

  it("rejects fees and slippage above the caps", () => {
    const problems = validateTerms({
      ...TERMS,
      fees: { entryFeeBps: 501, exitFeeBps: 0, managementFeeBps: 0 },
      maxSlippageBps: 1_001,
    });
    expect(problems).toHaveLength(2);
  });

  it("rejects an empty name and a long symbol", () => {
    expect(validateTerms({ ...TERMS, name: "  ", symbol: "X".repeat(17) })).toHaveLength(2);
  });
});

describe("FactoryClient", () => {
  it("encodes create_vault with byte arrays and the fee struct", () => {
    const call = client.createVaultCall(TERMS);
    expect([call.contractAddress, call.entrypoint]).toEqual([toAddress(FACTORY), "create_vault"]);
    // "Blue chips": no full 31-byte words, then the pending word and its length.
    expect(call.calldata).toEqual([
      "0",
      BigInt("0x" + Buffer.from("Blue chips").toString("hex")).toString(),
      "10",
      "0",
      BigInt("0x" + Buffer.from("vBLUE").toString("hex")).toString(),
      "5",
      "50",
      "25",
      "200",
      "100",
    ]);
  });

  it("finds the new vault in the receipt's events", () => {
    const events = [
      { from_address: "0x123", keys: [hash.getSelectorFromName("Transfer")] },
      { from_address: FACTORY, keys: [hash.getSelectorFromName("VaultCreated"), "0xabc", "0x1"] },
    ];
    expect(client.createdVault(events)).toBe(toAddress("0xabc"));
    expect(client.createdVault(events.slice(0, 1))).toBeNull();
  });
});
