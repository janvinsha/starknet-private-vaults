import type { PrivateVaultSummary } from "@/lib/private-vault-client";
import { returnBps } from "@/lib/private-vault-client";
import type { FeeConfig, VaultSummary } from "@/lib/vault-client";
import { sharePrice, sharesValue } from "@/lib/vault-math";

/** One row of the vault explorer. Every number comes straight from chain reads. */
export type ExplorerVault = {
  kind: "public" | "private";
  address: string;
  name: string;
  symbol: string;
  leader: string;
  asset: { symbol: string; decimals: number };
  fees: FeeConfig;
  /** Assets the vault holds, in the base asset. For the private vault, its last proven NAV. */
  totalAssets: bigint;
  /** Value of one share in base-asset units, or null before the first deposit. */
  sharePrice: bigint | null;
  /** The leader's own money in the vault, in the base asset. */
  leaderStake: bigint;
  status: "open" | "paused" | "waiting for proof" | "escape mode";
  /** Proven track record. Only the private vault has one; null means none yet. */
  record: { checkpoints: number; returnBps: number; maxDrawdownBps: number } | null;
  /** Position in the factory, for "newest first". The private vault has none. */
  index: number | null;
  href: string;
};

export function fromPublic(summary: VaultSummary, index: number): ExplorerVault {
  return {
    kind: "public",
    address: summary.address,
    name: summary.name,
    symbol: summary.symbol,
    leader: summary.leader,
    asset: { symbol: summary.asset.symbol, decimals: summary.asset.decimals },
    fees: summary.fees,
    totalAssets: summary.totalAssets,
    sharePrice: sharePrice(summary.totalAssets, summary.totalSupply, summary.shareDecimals),
    leaderStake: sharesValue(summary.leaderShares, summary.totalAssets, summary.totalSupply),
    status: summary.paused ? "paused" : "open",
    record: null,
    index,
    href: `/vaults/${summary.address}`,
  };
}

export function fromPrivate(summary: PrivateVaultSummary): ExplorerVault {
  const { record, flags } = summary;
  return {
    kind: "private",
    address: summary.address,
    name: summary.name,
    symbol: summary.symbol,
    leader: summary.leader,
    asset: { symbol: summary.asset.symbol, decimals: summary.asset.decimals },
    fees: summary.fees,
    totalAssets: summary.totalAssets,
    sharePrice: sharePrice(summary.totalAssets, summary.totalSupply, summary.shareDecimals),
    leaderStake: sharesValue(summary.leaderLockedShares, summary.totalAssets, summary.totalSupply),
    status: flags.escapeMode ? "escape mode" : flags.navFresh ? "open" : "waiting for proof",
    record:
      record.checkpoints === 0n
        ? null
        : {
            checkpoints: Number(record.checkpoints),
            returnBps: returnBps(record.firstSharePriceWad, record.latestSharePriceWad),
            maxDrawdownBps: record.maxDrawdownBps,
          },
    index: null,
    href: "/private",
  };
}

export type SortKey = "size" | "newest" | "fees" | "stake" | "return";

export type ExplorerFilter = {
  query: string;
  kind: "all" | "public" | "private";
  /** Only vaults led by this address, when set. */
  leader: string | null;
  hidePaused: boolean;
};

/** Total yearly-plus-entry-plus-exit fee, a rough "cheapest first" measure. */
export function totalFeeBps(fees: FeeConfig): number {
  return fees.entryFeeBps + fees.exitFeeBps + fees.managementFeeBps;
}

export function filterVaults(vaults: ExplorerVault[], filter: ExplorerFilter): ExplorerVault[] {
  const query = filter.query.trim().toLowerCase();
  const leader = filter.leader ? BigInt(filter.leader) : null;
  return vaults.filter((vault) => {
    if (filter.kind !== "all" && vault.kind !== filter.kind) return false;
    if (leader !== null && BigInt(vault.leader) !== leader) return false;
    if (filter.hidePaused && vault.status === "paused") return false;
    if (!query) return true;
    return [vault.name, vault.symbol, vault.leader, vault.address].some((text) =>
      text.toLowerCase().includes(query),
    );
  });
}

export function sortVaults(vaults: ExplorerVault[], key: SortKey): ExplorerVault[] {
  const byBig = (a: bigint, b: bigint) => (a === b ? 0 : a > b ? -1 : 1);
  const compare: Record<SortKey, (a: ExplorerVault, b: ExplorerVault) => number> = {
    size: (a, b) => byBig(a.totalAssets, b.totalAssets),
    newest: (a, b) => (b.index ?? -1) - (a.index ?? -1),
    fees: (a, b) => totalFeeBps(a.fees) - totalFeeBps(b.fees),
    stake: (a, b) => byBig(a.leaderStake, b.leaderStake),
    // Vaults without a proven record go last, whatever their other figures.
    return: (a, b) => (b.record?.returnBps ?? -Infinity) - (a.record?.returnBps ?? -Infinity),
  };
  return [...vaults].sort((a, b) => compare[key](a, b) || a.name.localeCompare(b.name));
}
