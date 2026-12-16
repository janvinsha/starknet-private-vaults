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

  it("runs the private vault with no settings at all", () => {
    const result = readConfig({});
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.config.network).toBe("sepolia");
      expect(result.config.rpcUrl).toMatch(/^https:\/\//);
      expect(result.config.publicVault).toBe(false);
      expect(BigInt(result.config.privateVaultAddress)).not.toBe(0n);
    }
  });

  it("lists every invalid setting", () => {
    const result = readConfig({
      NEXT_PUBLIC_STARKNET_NETWORK: "goerli",
      NEXT_PUBLIC_STARKNET_RPC_URL: "ftp://rpc.example",
      NEXT_PUBLIC_VAULT_ADDRESS: "not an address",
    });
    expect(result.ok).toBe(false);
    // Bad network, bad RPC URL, bad public vault, and a network that does not match the deployment.
    if (!result.ok) expect(result.problems).toHaveLength(4);
  });

  it("rejects the zero address", () => {
    const result = readConfig({
      NEXT_PUBLIC_STARKNET_RPC_URL: "https://rpc.example",
      NEXT_PUBLIC_VAULT_ADDRESS: "0x0",
    });
    expect(result.ok).toBe(false);
  });
});
