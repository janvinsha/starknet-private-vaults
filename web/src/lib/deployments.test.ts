import { describe, expect, it } from "vitest";

import { FACTORY_DEPLOYMENTS, factoryAddressFor } from "./deployments";

describe("factoryAddressFor", () => {
  it("returns the network's factory, or null when none is deployed", () => {
    for (const network of ["sepolia", "mainnet"] as const) {
      expect(factoryAddressFor(network)).toBe(FACTORY_DEPLOYMENTS[network] ?? null);
    }
  });

  it("has nothing on mainnet yet", () => {
    expect(factoryAddressFor("mainnet")).toBeNull();
  });
});
