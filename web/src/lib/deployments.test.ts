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
      "0x61188a269b105c9a7cf7483f806629f1cad476f41e519feab8313496df990a3",
    );
  });

  it("has nothing on mainnet yet", () => {
    expect(factoryAddressFor("mainnet")).toBeNull();
  });
});
