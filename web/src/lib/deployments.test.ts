import { describe, expect, it } from "vitest";

import { PRIVATE_VAULT_DEPLOYMENTS, privateVaultAddress } from "./deployments";

describe("privateVaultAddress", () => {
  it("uses the Sepolia deployment when none is configured", () => {
    expect(privateVaultAddress("sepolia")).toBe(PRIVATE_VAULT_DEPLOYMENTS.sepolia);
    expect(privateVaultAddress("sepolia", "  ")).toBe(PRIVATE_VAULT_DEPLOYMENTS.sepolia);
  });

  it("prefers the configured address", () => {
    expect(privateVaultAddress("sepolia", "0x123")).toBe("0x123");
  });

  it("has nothing on mainnet yet", () => {
    expect(privateVaultAddress("mainnet")).toBe("");
  });
});
