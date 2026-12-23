"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";

import { useApp } from "@/components/providers";
import { Reveal } from "@/components/motion";
import { PageTitle } from "@/components/page-title";
import { Amount, buttonPrimary, buttonSecondary, Chip, fieldInput, Notice, Select } from "@/components/ui";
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

const control = `${fieldInput} rounded-full text-sm`;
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
    <div className="space-y-6">
      <PageTitle
        title="Explore vaults"
        action={
          <Link href="/create" className={buttonPrimary}>
            Create a vault
          </Link>
        }
      >
        Every vault anyone has opened. Holdings stay private, so compare them by proven return, drawdown,
        terms and the leader&apos;s own stake.
      </PageTitle>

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
            <Select
              aria-label="Sort vaults"
              value={sort}
              onChange={(event) => setSort(event.target.value as SortKey)}
              pill
              wrapperClassName="w-auto shrink-0"
            >
              {SORTS.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </Select>
            <Chip checked={provenOnly} onChange={setProvenOnly}>
              Proven NAV only
            </Chip>
            <Chip checked={hideHalted} onChange={setHideHalted}>
              Hide halted
            </Chip>
            {address && (
              <Chip checked={mine} onChange={setMine}>
                Led by me
              </Chip>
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
  if (state.isPending) return <Loading>Reading vaults from Starknet…</Loading>;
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
        <div className="bg-paper animate-pop-in rounded-[28px] px-6 py-14 text-center">
          <p className="text-ink text-[15px] font-medium">
            {filtered ? "No vaults match." : "No vaults yet."}
          </p>
          <p className="text-ink-2 mt-1 text-sm">
            {filtered ? (
              "Try another search or clear the filters."
            ) : (
              <>
                Be the first to lead one.{" "}
                <Link href="/create" className="text-ink underline underline-offset-4">
                  Create a vault
                </Link>
              </>
            )}
          </p>
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((row, i) => (
            <Reveal as="li" key={row.summary.address} delay={Math.min(i, 5) * 70}>
              <VaultCard row={row} me={me} />
            </Reveal>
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
          ? { text: "proven", tone: "text-veil" }
          : { text: "proof overdue", tone: "text-amber-700" };

  return (
    <article className="group bg-paper flex h-full flex-col rounded-[28px] p-2.5">
      <div className="bg-surface flex flex-1 flex-col rounded-[20px] shadow-[0_1px_2px_rgb(0_0_0/0.04),0_6px_16px_-10px_rgb(0_0_0/0.12)] transition-[transform,box-shadow] duration-500 ease-[var(--ease-out-soft)] group-hover:-translate-y-1 group-hover:shadow-[0_2px_4px_rgb(0_0_0/0.04),0_18px_36px_-14px_rgb(0_0_0/0.22)]">
        <header className="px-5 pt-5 pb-3">
          <h2 className="text-ink min-w-0 text-[17px] font-medium tracking-tight break-words">{v.name}</h2>
          <p className="text-ink-2 mt-1 font-mono text-xs break-words">
            {v.symbol} · {v.asset.symbol} · led by {shortAddress(v.leader)}
            {mine && <span className="text-ink font-medium"> (you)</span>} ·{" "}
            <span className={state.tone}>{state.text}</span>
          </p>
        </header>
        <dl className="border-line mx-5 grid flex-1 grid-cols-2 gap-x-4 gap-y-3.5 border-t py-4 text-sm">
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
        <footer className="px-5 pb-5">
          <Link
            href={`/vaults/${v.address}`}
            className={`${buttonSecondary} group-hover:bg-ink w-full group-hover:text-white`}
          >
            {mine ? "Manage your vault" : "View and join"}
          </Link>
        </footer>
      </div>
    </article>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted text-xs">{label}</dt>
      <dd className="text-ink mt-0.5 break-words">{children}</dd>
    </div>
  );
}

function Loading({ children }: { children: ReactNode }) {
  return (
    <p className="text-muted flex items-center gap-2.5 font-mono text-xs">
      <span className="border-line-strong border-t-ink size-3.5 animate-spin rounded-full border-2" />
      {children}
    </p>
  );
}
