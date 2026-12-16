import { describe, expect, it } from "vitest";

import { filterVaults, fromPublic, sortVaults, type ExplorerVault } from "@/lib/vault-explorer";
import type { VaultSummary } from "@/lib/vault-client";

const ME = "0x0000000000000000000000000000000000000000000000000000000000000aaa";

function vault(overrides: Partial<VaultSummary>, index: number): ExplorerVault {
  return fromPublic(
    {
      address: `0x${index + 1}`,
      name: `Vault ${index}`,
      symbol: `V${index}`,
      shareDecimals: 18,
      asset: { address: "0x2", symbol: "USDC", decimals: 6 },
      leader: "0xbbb",
      fees: { entryFeeBps: 0, exitFeeBps: 0, managementFeeBps: 0 },
      maxSlippageBps: 100,
      paused: false,
      totalAssets: 0n,
      totalSupply: 0n,
      leaderShares: 0n,
      ...overrides,
    },
    index,
  );
}

const VAULTS = [
  vault({ name: "Blue chips", totalAssets: 500n, totalSupply: 500n, leaderShares: 100n }, 0),
  vault(
    {
      leader: ME,
      totalAssets: 2_000n * 10n ** 6n,
      totalSupply: 1_000n * 10n ** 18n,
      fees: { entryFeeBps: 100, exitFeeBps: 0, managementFeeBps: 0 },
    },
    1,
  ),
  vault({ paused: true }, 2),
];

describe("fromPublic", () => {
  it("values the leader's own shares at the vault's NAV", () => {
    expect(VAULTS[0]!.leaderStake).toBe(100n);
    expect(VAULTS[1]!.sharePrice).toBe(2n * 10n ** 6n);
  });

  it("has no share price or record before the first deposit", () => {
    expect(VAULTS[2]!.sharePrice).toBeNull();
    expect(VAULTS[2]!.record).toBeNull();
    expect(VAULTS[2]!.status).toBe("paused");
  });
});

describe("filterVaults", () => {
  const all = { query: "", kind: "all", leader: null, hidePaused: false } as const;

  it("matches the name, case-insensitively", () => {
    expect(filterVaults(VAULTS, { ...all, query: "BLUE" }).map((v) => v.name)).toEqual(["Blue chips"]);
  });

  it("keeps only the given leader's vaults", () => {
    expect(filterVaults(VAULTS, { ...all, leader: "0xaaa" })).toHaveLength(1);
  });

  it("hides paused vaults and other kinds", () => {
    expect(filterVaults(VAULTS, { ...all, hidePaused: true })).toHaveLength(2);
    expect(filterVaults(VAULTS, { ...all, kind: "private" })).toHaveLength(0);
  });
});

describe("sortVaults", () => {
  it("sorts by size, newest and fees", () => {
    expect(sortVaults(VAULTS, "size")[0]!.index).toBe(1);
    expect(sortVaults(VAULTS, "newest")[0]!.index).toBe(2);
    expect(sortVaults(VAULTS, "fees").at(-1)!.index).toBe(1);
  });

  it("does not change the list it was given", () => {
    const copy = [...VAULTS];
    sortVaults(VAULTS, "stake");
    expect(VAULTS).toEqual(copy);
  });
});
