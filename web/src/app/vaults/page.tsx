"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";

import { useApp } from "@/components/providers";
import { Amount, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useExplorer } from "@/hooks/use-explorer";
import { describeError } from "@/lib/errors";
import { formatBps, formatUnits, shortAddress } from "@/lib/format";
import { exploreVaults, leaderStakeBps, type ExplorerRow, type SortKey } from "@/lib/metrics";
import { sameAddress } from "@/lib/felt";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "return", label: "Best proven return" },
  { key: "drawdown", label: "Smallest worst drawdown" },
  { key: "size", label: "Largest" },
  { key: "stake", label: "Most leader stake" },
  { key: "fees", label: "Lowest fees" },
  { key: "newest", label: "Newest" },
];

const control = "border-line-strong bg-surface h-10 rounded-[3px] border px-3 text-sm sm:h-9";
const signed = (bps: number) => `${bps > 0 ? "+" : ""}${formatBps(bps)}`;

export default function ExplorePage() {
  const { factory } = useApp();
  const { address } = useWallet();
  const explorer = useExplorer();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("return");
  const [provenOnly, setProvenOnly] = useState(false);
  const [hideHalted, setHideHalted] = useState(false);
  const [mine, setMine] = useState(false);

  const rows = explorer.data?.rows;
  const shown = useMemo(
    () =>
      exploreVaults(
        rows ?? [],
        { query, provenOnly, hideHalted, leader: mine && address ? address : null },
        sort,
      ),
    [rows, query, provenOnly, hideHalted, mine, address, sort],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-ink text-lg font-semibold tracking-tight">Explore vaults</h1>
          <p className="text-ink-2 mt-0.5 text-sm">
            Every vault anyone has opened. Holdings stay private, so compare them by proven return, drawdown,
            terms and the leader&apos;s own stake.
          </p>
        </div>
        <Link
          href="/create"
          className="bg-accent hover:bg-accent-ink inline-flex h-10 items-center rounded-[3px] px-3.5 text-sm font-medium text-white sm:h-9"
        >
          Create a vault
        </Link>
      </div>

      {!factory ? (
        <Notice tone="warning">
          The vault factory isn&apos;t deployed on this network yet. Once it is, every vault anyone creates
          shows up here.
        </Notice>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Search by name, symbol, token or address"
              placeholder="Search name, symbol, token or address"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className={`${control} min-w-0 flex-1 basis-56`}
            />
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
            <Toggle checked={provenOnly} onChange={setProvenOnly}>
              Proven NAV only
            </Toggle>
            <Toggle checked={hideHalted} onChange={setHideHalted}>
              Hide halted
            </Toggle>
            {address && (
              <Toggle checked={mine} onChange={setMine}>
                Led by me
              </Toggle>
            )}
          </div>
          <ExplorerBody
            state={explorer}
            shown={shown}
            filtered={(rows?.length ?? 0) > shown.length}
            me={address}
          />
        </>
      )}
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="text-ink-2 flex h-10 items-center gap-2 text-sm sm:h-9">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

function ExplorerBody({
  state,
  shown,
  filtered,
  me,
}: {
  state: ReturnType<typeof useExplorer>;
  shown: ExplorerRow[];
  filtered: boolean;
  me: string | null | undefined;
}) {
  if (state.isPending) return <p className="text-muted font-mono text-xs">Reading vaults from Starknet…</p>;
  if (state.isError)
    return <Notice tone="error">Could not list vaults: {describeError(state.error)}.</Notice>;
  const { unreadable } = state.data;
  return (
    <div className="space-y-4">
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
          {shown.map((row) => (
            <li key={row.summary.address}>
              <VaultCard row={row} me={me} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function VaultCard({ row, me }: { row: ExplorerRow; me: string | null | undefined }) {
  const { summary: v, metrics: m } = row;
  const mine = Boolean(me && sameAddress(me, v.leader));
  const state = v.flags.escapeMode
    ? { text: "escape mode", tone: "text-red-700" }
    : v.flags.tradingHalted
      ? { text: "halted", tone: "text-amber-700" }
      : m.checkpoints === 0
        ? { text: "no proof yet", tone: "text-ink-2" }
        : v.flags.navFresh
          ? { text: "proven", tone: "text-accent-ink" }
          : { text: "proof overdue", tone: "text-amber-700" };

  return (
    <article className="border-line bg-surface flex h-full flex-col rounded-[3px] border">
      <header className="border-line border-b px-4 py-3">
        <h2 className="text-ink min-w-0 font-semibold break-words">{v.name}</h2>
        <p className="text-ink-2 mt-0.5 font-mono text-xs break-words">
          {v.symbol} · {v.asset.symbol} · led by {shortAddress(v.leader)}
          {mine && <span className="text-accent-ink"> (you)</span>} ·{" "}
          <span className={state.tone}>{state.text}</span>
        </p>
      </header>
      <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 px-4 py-3 text-sm">
        <Fact label="Proven NAV">
          {m.checkpoints === 0 ? (
            <span className="text-muted">Not proven yet</span>
          ) : (
            <Amount value={formatUnits(v.totalAssets, v.asset.decimals, 2)} unit={v.asset.symbol} />
          )}
        </Fact>
        <Fact label="Return since first proof">
          {m.returnBps === null ? (
            <span className="text-muted">Needs 2 proofs</span>
          ) : (
            <span className="font-mono tabular-nums">{signed(m.returnBps)}</span>
          )}
        </Fact>
        <Fact label="Worst drawdown">
          {m.checkpoints === 0 ? (
            <span className="text-muted">—</span>
          ) : (
            <span className="font-mono tabular-nums">{formatBps(m.maxDrawdownBps)}</span>
          )}
        </Fact>
        <Fact label="Leader's locked stake">
          <span className="font-mono tabular-nums">{formatBps(leaderStakeBps(v))}</span>
        </Fact>
        <Fact label="Fees (entry · exit · yearly)">
          <span className="font-mono tabular-nums">
            {formatBps(v.fees.entryFeeBps)} · {formatBps(v.fees.exitFeeBps)} ·{" "}
            {formatBps(v.fees.managementFeeBps)}
          </span>
        </Fact>
        <Fact label="Proofs">
          <span className="font-mono tabular-nums">{m.checkpoints}</span>
        </Fact>
      </dl>
      <footer className="border-line border-t p-3">
        <Link
          href={`/vaults/${v.address}`}
          className="border-line-strong text-ink hover:bg-paper flex h-10 items-center justify-center rounded-[3px] border text-sm font-medium sm:h-9"
        >
          {mine ? "Manage your vault" : "View and join"}
        </Link>
      </footer>
    </article>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-ink-2 text-xs">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}
