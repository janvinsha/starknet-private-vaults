import { constants } from "starknet";
import { describe, expect, it } from "vitest";

import { readConfig } from "@/lib/config";

const VAULT = "0x0123";

describe("readConfig", () => {
  it("accepts a complete sepolia setup", () => {
    const result = readConfig({
      NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
      NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example/sepolia",
      NEXT_PUBLIC_VAULT_ADDRESS: VAULT,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.config.chainId).toBe(constants.StarknetChainId.SN_SEPOLIA);
      expect(BigInt(result.config.vaultAddress)).toBe(0x123n);
    }
  });

  it("lists every missing or invalid setting", () => {
    const result = readConfig({ NEXT_PUBLIC_STARKNET_NETWORK: "goerli" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems).toHaveLength(3);
  });

  it("reads an optional factory address", () => {
    const result = readConfig({
      NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example",
      NEXT_PUBLIC_VAULT_ADDRESS: VAULT,
      NEXT_PUBLIC_VAULT_FACTORY_ADDRESS: "0x0456",
    });
    expect(result.ok && result.config.factoryAddress && BigInt(result.config.factoryAddress)).toBe(0x456n);
  });

  it("rejects a malformed factory address", () => {
    const result = readConfig({
      NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example",
      NEXT_PUBLIC_VAULT_ADDRESS: VAULT,
      NEXT_PUBLIC_VAULT_FACTORY_ADDRESS: "not-an-address",
    });
    expect(result.ok).toBe(false);
  });

  it("rejects the zero address", () => {
    const result = readConfig({
      NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example",
      NEXT_PUBLIC_VAULT_ADDRESS: "0x0",
    });
    expect(result.ok).toBe(false);
  });
});
