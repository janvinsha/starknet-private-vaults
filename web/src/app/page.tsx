"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { useApp } from "@/components/providers";
import { contractUrl } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { STRK20_CONTRACTS } from "@/lib/strk20";

const STEPS = [
  {
    title: "Pick a vault and deposit",
    body: "Anyone can open a vault and lead it. You compare them by proven return, drawdown, fees and the leader's own locked stake, then deposit once and get shares back.",
  },
  {
    title: "The leader trades privately",
    body: "The vault's money lives as notes in Starknet's STRK20 privacy pool. Each trade runs through a fresh one-time account and lands back in the pool, and a guardian checks it against the vault's limits before co-signing.",
  },
  {
    title: "The share price is proven",
    body: "The vault only accepts a new NAV when a STARK proof shows it was computed from the vault's real pool notes at a fixed block. Return and drawdown are built from those proven checkpoints.",
  },
];

const PRIVATE = ["What the vault holds", "Each trade the leader makes"];

const PUBLIC = [
  "The NAV and share price, each with a proof behind it",
  "The vault's terms, fees and risk limits, fixed at creation",
  "Its return and drawdown over every proven checkpoint",
];

export default function HomePage() {
  const { config } = useApp();
  const factory = config.factoryAddress;
  const pool = STRK20_CONTRACTS[config.network].pool;

  return (
    <div className="-mt-6 pb-10">
      <section className="grid items-center gap-10 py-14 sm:py-20 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div>
          <span className="border-line bg-surface text-ink-2 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs">
            <span className="bg-accent size-1.5 rounded-full" />
            Live on Starknet {config.network === "mainnet" ? "mainnet" : "Sepolia testnet"}
          </span>
          <h1 className="text-ink mt-5 max-w-2xl text-4xl leading-[1.1] font-semibold tracking-tight sm:text-5xl">
            Follow a good trader without showing the world the trades.
          </h1>
          <p className="text-ink-2 mt-5 max-w-xl text-base leading-relaxed">
            Veilfund is private copy-trading and index vaults on Starknet. Any trader can open a vault and
            lead it, and you pick the one to follow. Every vault keeps its holdings and trades in
            Starknet&apos;s STRK20 privacy pool, and every NAV comes with a STARK proof.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <ButtonLink href="/vaults">Explore vaults</ButtonLink>
            <ButtonLink href="/create" variant="secondary">
              Create a vault
            </ButtonLink>
          </div>
        </div>
        <LedgerCard />
      </section>

      <Section eyebrow="How it works" title="Three steps, and you only do the first one.">
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <li key={step.title} className="border-line bg-surface rounded-[3px] border p-5">
              <span className="bg-accent-wash text-accent-ink inline-flex size-7 items-center justify-center rounded-full font-mono text-xs font-medium">
                {i + 1}
              </span>
              <h3 className="text-ink mt-4 text-[15px] font-semibold">{step.title}</h3>
              <p className="text-ink-2 mt-2 leading-relaxed">{step.body}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section eyebrow="Privacy, simply" title="Hide the strategy. Prove the numbers.">
        <p className="text-ink-2 -mt-2 mb-6 max-w-2xl leading-relaxed">
          When a trader&apos;s positions sit on chain in the open, anyone can copy them for free or front-run
          their next move. Veilfund keeps the strategy private and the numbers you need to trust public.
          Anyone can rebuild a depositor&apos;s statement from the proven record.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <ListCard title="Stays private" items={PRIVATE} tone="private" />
          <ListCard title="Stays public" items={PUBLIC} tone="public" />
        </div>
      </Section>

      <Section eyebrow="Built on Starknet" title="Uses the real STRK20 privacy pool.">
        <div className="border-line bg-surface grid gap-6 rounded-[3px] border p-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <p className="text-ink-2 max-w-2xl leading-relaxed">
            Veilfund doesn&apos;t run its own mixer. Each vault holds its funds as notes in Starknet&apos;s
            STRK20 privacy pool, the same pool any Starknet user can shield tokens in. Four small contracts
            add the rest: the vault, a factory that lets anyone open one, a NAV reporter that checks the
            proof, and a trade guard that enforces the vault&apos;s limits.
          </p>
          <dl className="space-y-2 font-mono text-xs">
            <AddressRow
              label="Factory"
              href={factory ? contractUrl(config.network, factory) : undefined}
              address={factory}
            />
            <AddressRow label="Pool" href={contractUrl(config.network, pool)} address={pool} />
          </dl>
        </div>
      </Section>

      <Section eyebrow="Where it stands" title="Here's what works today and what's still mocked.">
        <ul className="border-line bg-surface divide-line divide-y rounded-[3px] border">
          <StatusRow tag="Built" tone="live">
            The four contracts are built and tested: anyone can open a vault, deposit, request a withdrawal,
            and use the escape hatch if the guardian stops paying out.
          </StatusRow>
          {factory ? (
            <StatusRow tag="Live" tone="live">
              The factory is deployed on {config.network === "mainnet" ? "mainnet" : "Sepolia"} against the
              real STRK20 pool. Open a vault from Create and it shows up in Explore.
            </StatusRow>
          ) : (
            <StatusRow tag="Waiting" tone="waiting">
              The factory isn&apos;t deployed on this network yet, so Explore is empty for now.
            </StatusRow>
          )}
          <StatusRow tag="Waiting" tone="waiting">
            NAV proofs need Starknet&apos;s prover. Until a vault&apos;s first proven NAV lands, its return
            and drawdown stay blank.
          </StatusRow>
          <StatusRow tag="Waiting" tone="waiting">
            Moving deposits into the pool, trading and private deposits are in the contracts, but they wait on
            Starknet&apos;s screening and note indexer, so the app doesn&apos;t offer them yet.
          </StatusRow>
          <StatusRow tag="Mocked" tone="mocked">
            On testnet the DEX and the token prices are mocks. A real DEX route and live Pragma prices come
            with mainnet.
          </StatusRow>
        </ul>
      </Section>

      <section className="border-line bg-ink mt-16 flex flex-col items-start justify-between gap-6 rounded-[3px] border p-8 text-white sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-semibold">Find a vault to follow.</h2>
          <p className="mt-1 text-white/70">
            Connect a Starknet wallet to compare leaders by their proven return, drawdown and terms.
          </p>
        </div>
        <Link
          href="/vaults"
          className="text-ink hover:bg-paper inline-flex h-10 shrink-0 items-center rounded-[3px] bg-white px-4 font-medium transition-colors"
        >
          Explore vaults
        </Link>
      </section>
    </div>
  );
}

function ButtonLink({
  href,
  variant = "primary",
  children,
}: {
  href: string;
  variant?: "primary" | "secondary";
  children: ReactNode;
}) {
  const styles =
    variant === "primary"
      ? "bg-accent text-white hover:bg-accent-ink"
      : "border border-line-strong bg-surface text-ink hover:bg-paper";
  return (
    <Link
      href={href}
      className={`focus-visible:outline-accent inline-flex h-10 items-center rounded-[3px] px-4 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${styles}`}
    >
      {children}
    </Link>
  );
}

/** A sketch of what an outside observer sees versus what a depositor sees. */
function LedgerCard() {
  const rows = [
    { label: "Vault holdings", seen: "Hidden" },
    { label: "Leader's last trade", seen: "Hidden" },
    { label: "Share price", seen: "Public, with proof" },
  ];
  return (
    <figure className="border-line bg-surface rounded-[3px] border shadow-[0_1px_0_rgba(0,0,0,0.03),0_12px_32px_-16px_rgba(0,0,0,0.18)]">
      <figcaption className="border-line text-ink-2 flex h-10 items-center justify-between border-b px-4 text-xs">
        <span className="text-ink font-medium">What the chain sees</span>
        <span className="font-mono">example</span>
      </figcaption>
      <dl className="divide-line divide-y">
        {rows.map((row) => {
          const hidden = row.seen === "Hidden";
          return (
            <div key={row.label} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <dt className="text-ink-2">{row.label}</dt>
              <dd
                className={hidden ? "bg-ink/80 h-4 w-24 rounded-[2px]" : "text-ink font-mono text-xs"}
                aria-label={row.seen}
              >
                {hidden ? null : row.seen}
              </dd>
            </div>
          );
        })}
      </dl>
    </figure>
  );
}

function Section({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <section className="border-line border-t py-14">
      <p className="text-accent text-xs font-medium tracking-wide uppercase">{eyebrow}</p>
      <h2 className="text-ink mt-2 mb-8 max-w-2xl text-2xl font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

function ListCard({ title, items, tone }: { title: string; items: string[]; tone: "private" | "public" }) {
  return (
    <div className="border-line bg-surface rounded-[3px] border p-5">
      <h3 className="text-ink flex items-center gap-2 text-[15px] font-semibold">
        <span className={`size-2 rounded-full ${tone === "private" ? "bg-ink" : "bg-accent"}`} />
        {title}
      </h3>
      <ul className="mt-3 space-y-2">
        {items.map((item) => (
          <li key={item} className="text-ink-2 flex gap-2 leading-relaxed">
            <span className="text-muted">·</span>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddressRow({ label, address, href }: { label: string; address: string | null; href?: string }) {
  return (
    <div className="flex gap-3">
      <dt className="text-muted w-14">{label}</dt>
      <dd>
        {address && href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="text-ink hover:text-accent underline-offset-2 hover:underline"
          >
            {shortAddress(address)}
          </a>
        ) : (
          <span className="text-muted">not set</span>
        )}
      </dd>
    </div>
  );
}

const STATUS_TONES = {
  live: "bg-accent-wash text-accent-ink",
  waiting: "bg-amber-50 text-amber-800",
  mocked: "bg-paper text-ink-2 border border-line",
} as const;

function StatusRow({
  tag,
  tone,
  children,
}: {
  tag: string;
  tone: keyof typeof STATUS_TONES;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-baseline sm:gap-5">
      <span
        className={`inline-flex w-fit shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium sm:w-20 sm:justify-center ${STATUS_TONES[tone]}`}
      >
        {tag}
      </span>
      <p className="text-ink-2 leading-relaxed">{children}</p>
    </li>
  );
}
