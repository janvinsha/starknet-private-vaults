"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { PulseDot, Reveal, WordsIn } from "@/components/motion";
import { useApp } from "@/components/providers";
import { buttonPrimary, buttonSecondary } from "@/components/ui";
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
    <div className="pb-6">
      <section className="grid items-center gap-12 pt-8 pb-16 sm:pb-24 lg:grid-cols-[minmax(0,1fr)_380px] lg:pt-0">
        <div>
          <span className="text-ink-2 animate-word-in inline-flex items-center gap-2.5 text-[13px]">
            <PulseDot />
            Live on Starknet {config.network === "mainnet" ? "mainnet" : "Sepolia testnet"}
          </span>
          <h1 className="mt-5 max-w-2xl text-[34px] leading-[1.12] font-normal tracking-[-0.03em] sm:text-[44px]">
            <WordsIn text="Follow a good trader" delay={80} className="text-ink" />{" "}
            <WordsIn text="without showing the world the trades." delay={260} className="text-muted" />
          </h1>
          <p
            className="text-ink-2 animate-word-in mt-6 max-w-xl text-[15px] leading-[1.7]"
            style={{ animationDelay: "520ms" }}
          >
            Veilfund is private copy-trading and index vaults on Starknet. Any trader can open a vault and
            lead it, and you pick the one to follow. Every vault keeps its holdings and trades in
            Starknet&apos;s STRK20 privacy pool, and every NAV comes with a STARK proof.
          </p>
          <div className="animate-word-in mt-8 flex flex-wrap gap-2.5" style={{ animationDelay: "640ms" }}>
            <ButtonLink href="/vaults" arrow>
              Explore vaults
            </ButtonLink>
            <ButtonLink href="/create" variant="secondary">
              Create a vault
            </ButtonLink>
          </div>
        </div>
        <Reveal delay={300}>
          <LedgerCard />
        </Reveal>
      </section>

      <Section eyebrow="How it works" title="Three steps, and you only do the first one.">
        <ol className="grid gap-3 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <Reveal as="li" key={step.title} delay={i * 90} className="group bg-paper rounded-[28px] p-3">
              <div className="bg-surface h-full rounded-[20px] p-5 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_6px_16px_-10px_rgb(0_0_0/0.12)] transition-[transform,box-shadow] duration-500 ease-[var(--ease-out-soft)] group-hover:-translate-y-1 group-hover:shadow-[0_2px_4px_rgb(0_0_0/0.04),0_18px_36px_-14px_rgb(0_0_0/0.22)]">
                <span className="text-muted font-mono text-xs">0{i + 1}</span>
                <h3 className="text-ink mt-6 text-[17px] leading-snug font-medium tracking-tight">
                  {step.title}
                </h3>
                <p className="text-ink-2 mt-2 leading-relaxed">{step.body}</p>
              </div>
            </Reveal>
          ))}
        </ol>
      </Section>

      <Section eyebrow="Privacy, simply" title="Hide the strategy. Prove the numbers.">
        <p className="text-ink-2 -mt-3 mb-8 max-w-2xl text-[15px] leading-[1.7]">
          When a trader&apos;s positions sit on chain in the open, anyone can copy them for free or front-run
          their next move. Veilfund keeps the strategy private and the numbers you need to trust public.
          Anyone can rebuild a depositor&apos;s statement from the proven record.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <ListCard title="Stays private" items={PRIVATE} tone="private" />
          <ListCard title="Stays public" items={PUBLIC} tone="public" />
        </div>
      </Section>

      <Section eyebrow="Built on Starknet" title="Uses the real STRK20 privacy pool.">
        <div className="bg-paper grid gap-6 rounded-[28px] p-6 sm:p-8 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <p className="text-ink-2 max-w-2xl text-[15px] leading-[1.7]">
            Veilfund doesn&apos;t run its own mixer. Each vault holds its funds as notes in Starknet&apos;s
            STRK20 privacy pool, the same pool any Starknet user can shield tokens in. Four small contracts
            add the rest: the vault, a factory that lets anyone open one, a NAV reporter that checks the
            proof, and a trade guard that enforces the vault&apos;s limits.
          </p>
          <dl className="bg-surface space-y-2.5 rounded-2xl px-4 py-3.5 font-mono text-xs shadow-[0_1px_2px_rgb(0_0_0/0.05)]">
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
        <ul className="border-line divide-line divide-y border-y">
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

      <Reveal
        as="section"
        className="bg-ink relative mt-20 flex flex-col items-start justify-between gap-6 overflow-hidden rounded-[28px] p-8 text-white sm:flex-row sm:items-center sm:p-10"
      >
        <div>
          <h2 className="text-[22px] font-normal tracking-tight">Find a vault to follow.</h2>
          <p className="mt-1.5 text-white/60">
            Connect a Starknet wallet to compare leaders by their proven return, drawdown and terms.
          </p>
        </div>
        <Link
          href="/vaults"
          className="group text-ink hover:bg-paper inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-5 font-medium transition-[background-color,transform] duration-200 active:scale-[0.97]"
        >
          Explore vaults
          <Arrow />
        </Link>
      </Reveal>
    </div>
  );
}

function ButtonLink({
  href,
  variant = "primary",
  arrow = false,
  children,
}: {
  href: string;
  variant?: "primary" | "secondary";
  arrow?: boolean;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={`group ${variant === "primary" ? buttonPrimary : buttonSecondary}`}>
      {children}
      {arrow && <Arrow />}
    </Link>
  );
}

/** A small arrow that nudges forward when its link is hovered. */
function Arrow() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-3.5 transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:translate-x-0.5"
      aria-hidden="true"
    >
      <path
        d="M3 8h9M8.5 4.5 12 8l-3.5 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A sketch of what an outside observer sees versus what a depositor sees. */
function LedgerCard() {
  const rows = [
    { label: "Vault holdings", hidden: true },
    { label: "Leader's last trade", hidden: true },
    { label: "Share price", hidden: false },
  ];
  return (
    <figure className="group bg-paper rounded-[28px] p-3">
      <div className="bg-surface rounded-[20px] shadow-[0_1px_2px_rgb(0_0_0/0.04),0_10px_28px_-14px_rgb(0_0_0/0.2)] transition-[transform,box-shadow] duration-500 ease-[var(--ease-out-soft)] group-hover:-translate-y-1 group-hover:shadow-[0_2px_4px_rgb(0_0_0/0.04),0_22px_40px_-16px_rgb(0_0_0/0.26)]">
        <div className="border-line text-ink-2 flex h-12 items-center justify-between border-b px-5 text-xs">
          <span className="text-ink text-[13px] font-medium">What the chain sees</span>
          <span className="bg-paper rounded-full px-2 py-0.5 font-mono text-[11px]">example</span>
        </div>
        <dl className="divide-line divide-y">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-4 px-5 py-4">
              <dt className="text-ink-2">{row.label}</dt>
              {row.hidden ? (
                <dd className="bg-veil-wash text-veil inline-flex items-center gap-1.5 rounded-full py-1 pr-3 pl-2.5 text-xs font-medium">
                  <LockIcon />
                  Hidden
                </dd>
              ) : (
                <dd className="flex items-center gap-2">
                  <span className="unveil text-ink font-mono text-sm tabular-nums [--unveil-delay:500ms]">
                    1.042 USDC
                  </span>
                  <span className="text-good bg-good/10 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium">
                    <CheckIcon />
                    Proven
                  </span>
                </dd>
              )}
            </div>
          ))}
        </dl>
      </div>
      <figcaption className="text-ink-2 px-3 pt-3 pb-1 text-[13px] leading-relaxed">
        Holdings and trades stay private. Only the share price is published, with a STARK proof.
      </figcaption>
    </figure>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true" className="size-3">
      <rect x="2.25" y="5.25" width="7.5" height="5.25" rx="1.25" fill="currentColor" />
      <path d="M4 5.25V4a2 2 0 0 1 4 0v1.25" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true" className="size-2.5">
      <path
        d="M2.5 6.2 5 8.5l4.5-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Section({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <Reveal as="section" className="py-14 sm:py-16">
      <p className="text-muted text-[13px]">{eyebrow}</p>
      <h2 className="text-ink mt-1.5 mb-8 max-w-2xl text-[24px] leading-snug font-normal tracking-[-0.02em]">
        {title}
      </h2>
      {children}
    </Reveal>
  );
}

function ListCard({ title, items, tone }: { title: string; items: string[]; tone: "private" | "public" }) {
  return (
    <div className="border-line bg-surface hover:border-line-strong rounded-[22px] border p-6 transition-colors duration-300">
      <h3 className="text-ink flex items-center gap-2.5 text-[15px] font-medium">
        {tone === "private" ? <span className="bg-ink size-[7px] rounded-full" /> : <PulseDot />}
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
            className="text-ink decoration-line-strong hover:decoration-ink underline underline-offset-4 transition-colors"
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
  live: "bg-[#eef8f1] text-[#14532d]",
  waiting: "bg-amber-50 text-amber-800",
  mocked: "bg-paper text-ink-2",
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
    <li className="group flex flex-col gap-2 py-4 sm:flex-row sm:items-baseline sm:gap-6">
      <span
        className={`inline-flex w-fit shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium sm:w-20 sm:justify-center ${STATUS_TONES[tone]}`}
      >
        {tag}
      </span>
      <p className="text-ink-2 group-hover:text-ink leading-relaxed transition-colors duration-300">
        {children}
      </p>
    </li>
  );
}
