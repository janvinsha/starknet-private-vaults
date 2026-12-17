import { describe, expect, it } from "vitest";

import { FACTORY_DEPLOYMENTS, factoryAddressFor } from "./deployments";

describe("factoryAddressFor", () => {
  it("returns the network's factory, or null when none is deployed", () => {
    for (const network of ["sepolia", "mainnet"] as const) {
      expect(factoryAddressFor(network)).toBe(FACTORY_DEPLOYMENTS[network] ?? null);
    }
  });

  it("matches the Sepolia factory in deployments/sepolia.json", () => {
    expect(factoryAddressFor("sepolia")).toBe(
      "0x5af389f79a531044de172a68b7908f40cd08632e3dd5524282c36aea99a0050",
    );
  });

  it("has nothing on mainnet yet", () => {
    expect(factoryAddressFor("mainnet")).toBeNull();
  });
});
