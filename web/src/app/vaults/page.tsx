"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { Amount, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useExplorer } from "@/hooks/use-explorer";
import { describeError } from "@/lib/errors";
import { formatBps, formatUnits, shortAddress } from "@/lib/format";
import {
  filterVaults,
  sortVaults,
  type ExplorerFilter,
  type ExplorerVault,
  type SortKey,
} from "@/lib/vault-explorer";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "size", label: "Largest" },
  { key: "newest", label: "Newest" },
  { key: "fees", label: "Lowest fees" },
  { key: "stake", label: "Most leader stake" },
  { key: "return", label: "Best proven return" },
];

const KINDS: { key: ExplorerFilter["kind"]; label: string }[] = [
  { key: "all", label: "All" },
  { key: "public", label: "Public" },
  { key: "private", label: "Private" },
];

const control = "border-line-strong bg-surface h-10 rounded-[3px] border px-3 text-sm sm:h-9";

export default function ExplorePage() {
  const { address } = useWallet();
  const explorer = useExplorer();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<ExplorerFilter["kind"]>("all");
  const [sort, setSort] = useState<SortKey>("size");
  const [mine, setMine] = useState(false);
  const [hidePaused, setHidePaused] = useState(false);

  const shown = useMemo(() => {
    const vaults = explorer.data?.vaults ?? [];
    const filter = { query, kind, leader: mine && address ? address : null, hidePaused };
    return sortVaults(filterVaults(vaults, filter), sort);
  }, [explorer.data, query, kind, sort, mine, hidePaused, address]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-ink text-lg font-semibold tracking-tight">Explore vaults</h1>
          <p className="text-ink-2 mt-0.5 text-sm">
            Every vault anyone has opened. Compare the leader, fees and their own stake, then join one.
          </p>
        </div>
        <Link
          href="/create"
          className="bg-accent hover:bg-accent-ink inline-flex h-10 items-center rounded-[3px] px-3.5 text-sm font-medium text-white sm:h-9"
        >
          Create a vault
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          aria-label="Search by name, symbol or address"
          placeholder="Search name, symbol or address"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className={`${control} min-w-0 flex-1 basis-56`}
        />
        <div role="group" aria-label="Vault type" className="border-line-strong flex rounded-[3px] border">
          {KINDS.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={kind === item.key}
              onClick={() => setKind(item.key)}
              className={`h-10 px-3 text-sm sm:h-[34px] ${
                kind === item.key ? "bg-ink text-white" : "text-ink-2 hover:text-ink"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <select
          aria-label="Sort vaults"
          value={sort}
          onChange={(event) => setSort(event.target.value as SortKey)}
          className={control}
        >
          {SORTS.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </select>
        <label className="text-ink-2 flex h-10 items-center gap-2 text-sm sm:h-9">
          <input type="checkbox" checked={hidePaused} onChange={(e) => setHidePaused(e.target.checked)} />
          Hide paused
        </label>
        {address && (
          <label className="text-ink-2 flex h-10 items-center gap-2 text-sm sm:h-9">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
            Led by me
          </label>
        )}
      </div>

      <ExplorerBody
        state={explorer}
        shown={shown}
        filtered={(explorer.data?.vaults.length ?? 0) > shown.length}
        me={address}
      />
    </div>
  );
}

function ExplorerBody({
  state,
  shown,
  filtered,
  me,
}: {
  state: ReturnType<typeof useExplorer>;
  shown: ExplorerVault[];
  filtered: boolean;
  me: string | null | undefined;
}) {
  if (state.isPending) return <p className="text-muted font-mono text-xs">Reading vaults from Starknet…</p>;
  if (state.isError) {
    return <Notice tone="error">Could not list vaults: {describeError(state.error)}.</Notice>;
  }
  const { factory, unreadable } = state.data;
  return (
    <div className="space-y-4">
      {!factory && (
        <Notice tone="warning">
          The vault factory isn&apos;t deployed on this network yet, so only the private vault is listed. Once
          it is, every vault anyone creates shows up here.
        </Notice>
      )}
      {unreadable.length > 0 && (
        <Notice tone="warning">
          {unreadable.length === 1 ? "One vault" : `${unreadable.length} vaults`} could not be read just now
          and {unreadable.length === 1 ? "is" : "are"} left out.
        </Notice>
      )}
      {shown.length === 0 ? (
        <div className="border-line bg-surface rounded-[3px] border px-4 py-10 text-center">
          <p className="text-ink font-medium">{filtered ? "No vaults match." : "No vaults yet."}</p>
          <p className="text-ink-2 mt-1 text-sm">
            {filtered ? (
              "Try another search or clear the filters."
            ) : (
              <>
                Be the first to lead one.{" "}
                <Link href="/create" className="text-accent-ink underline">
                  Create a vault
                </Link>
              </>
            )}
          </p>
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {shown.map((vault) => (
            <li key={vault.address}>
              <VaultCard vault={vault} me={me} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function VaultCard({ vault, me }: { vault: ExplorerVault; me: string | null | undefined }) {
  const { asset, fees } = vault;
  const mine = Boolean(me && BigInt(me) === BigInt(vault.leader));
  const statusTone =
    vault.status === "open" ? "text-accent-ink" : vault.status === "paused" ? "text-amber-700" : "text-ink-2";

  return (
    <article className="border-line bg-surface flex h-full flex-col rounded-[3px] border">
      <header className="border-line border-b px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-ink min-w-0 font-semibold break-words">{vault.name}</h2>
          <span
            className={`shrink-0 rounded-[3px] border px-1.5 py-0.5 font-mono text-[11px] uppercase ${
              vault.kind === "private" ? "border-ink text-ink" : "border-line-strong text-ink-2"
            }`}
          >
            {vault.kind}
          </span>
        </div>
        <p className="text-ink-2 mt-0.5 font-mono text-xs break-words">
          {vault.symbol} · led by {shortAddress(vault.leader)}
          {mine && <span className="text-accent-ink"> (you)</span>} ·{" "}
          <span className={statusTone}>{vault.status}</span>
        </p>
      </header>
      <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 px-4 py-3 text-sm">
        <Fact label="Vault size">
          <Amount value={formatUnits(vault.totalAssets, asset.decimals, 2)} unit={asset.symbol} />
        </Fact>
        <Fact label="Share price">
          {vault.sharePrice === null ? (
            <span className="text-muted">No deposits yet</span>
          ) : (
            <Amount value={formatUnits(vault.sharePrice, asset.decimals)} unit={asset.symbol} />
          )}
        </Fact>
        <Fact label="Leader's own stake">
          {vault.leaderStake === 0n ? (
            <span className="text-muted">None</span>
          ) : (
            <Amount value={formatUnits(vault.leaderStake, asset.decimals, 2)} unit={asset.symbol} />
          )}
        </Fact>
        <Fact label="Fees (entry · exit · yearly)">
          <span className="font-mono tabular-nums">
            {formatBps(fees.entryFeeBps)} · {formatBps(fees.exitFeeBps)} · {formatBps(fees.managementFeeBps)}
          </span>
        </Fact>
        <div className="col-span-2">
          <dt className="text-ink-2 text-xs">Proven track record</dt>
          <dd className="mt-0.5">
            {vault.record ? (
              <span className="font-mono tabular-nums">
                {formatBps(vault.record.returnBps)} over {vault.record.checkpoints} proofs · worst drop{" "}
                {formatBps(vault.record.maxDrawdownBps)}
              </span>
            ) : (
              <span className="text-muted">
                {vault.kind === "private" ? "No NAV proofs on chain yet" : "Public vault, no proofs needed"}
              </span>
            )}
          </dd>
        </div>
      </dl>
      <footer className="border-line border-t p-3">
        <Link
          href={vault.href}
          className="border-line-strong text-ink hover:bg-paper flex h-10 items-center justify-center rounded-[3px] border text-sm font-medium sm:h-9"
        >
          {mine ? "Manage your vault" : "View and join"}
        </Link>
      </footer>
    </article>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-ink-2 text-xs">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}
