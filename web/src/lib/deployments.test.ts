import { describe, expect, it } from "vitest";

import {
  FACTORY_DEPLOYMENTS,
  PRIVATE_VAULT_DEPLOYMENTS,
  factoryAddressFor,
  privateVaultAddress,
} from "./deployments";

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

describe("factoryAddressFor", () => {
  it("uses the Sepolia factory", () => {
    expect(factoryAddressFor("sepolia")).toBe(FACTORY_DEPLOYMENTS.sepolia);
    expect(BigInt(factoryAddressFor("sepolia") ?? "0")).toBe(
      0x8234be92881ff30731bb38979682ea5c3ccc126dc133df0acbd960f5d26f12n,
    );
  });

  it("has nothing on mainnet yet", () => {
    expect(factoryAddressFor("mainnet")).toBeNull();
  });
});
