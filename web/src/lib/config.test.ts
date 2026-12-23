import { constants } from "starknet";
import { describe, expect, it } from "vitest";

import { readConfig } from "@/lib/config";
import { factoryAddressFor } from "@/lib/deployments";

const RPC = "https://rpc.example/sepolia";

describe("readConfig", () => {
  it("accepts a sepolia setup with only an RPC", () => {
    const result = readConfig({ NEXT_PUBLIC_STARKNET_RPC_URL: RPC });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.config.chainId).toBe(constants.StarknetChainId.SN_SEPOLIA);
      expect(result.config.factoryAddress).toBe(factoryAddressFor("sepolia"));
      expect(result.config.testFaucet).toBe(false);
    }
  });

  it("lists every invalid setting", () => {
    const result = readConfig({ NEXT_PUBLIC_STARKNET_NETWORK: "goerli" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems).toHaveLength(2);
  });

  it("reads the factory address", () => {
    const result = readConfig({
      NEXT_PUBLIC_STARKNET_RPC_URL: RPC,
      NEXT_PUBLIC_VAULT_FACTORY_ADDRESS: "0x0456",
    });
    expect(result.ok && result.config.factoryAddress && BigInt(result.config.factoryAddress)).toBe(0x456n);
  });

  it("rejects a malformed or zero factory address", () => {
    for (const bad of ["not-an-address", "0x0"]) {
      expect(
        readConfig({ NEXT_PUBLIC_STARKNET_RPC_URL: RPC, NEXT_PUBLIC_VAULT_FACTORY_ADDRESS: bad }).ok,
      ).toBe(false);
    }
  });

  it("keeps the test faucet off mainnet", () => {
    const result = readConfig({
      NEXT_PUBLIC_STARKNET_NETWORK: "mainnet",
      NEXT_PUBLIC_STARKNET_RPC_URL: RPC,
      NEXT_PUBLIC_TEST_FAUCET: "true",
    });
    expect(result.ok).toBe(false);
  });
});
