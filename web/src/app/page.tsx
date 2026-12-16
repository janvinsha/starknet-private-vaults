"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { useApp } from "@/components/providers";
import { privateVaultAddress } from "@/lib/deployments";
import { contractUrl } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";
import { STRK20_CONTRACTS } from "@/lib/strk20";

const STEPS = [
  {
    title: "Pick a vault and deposit",
    body: "Anyone can open a vault and lead it. You compare them by leader, fees, the leader's own stake and track record, then deposit once and get shares back.",
  },
  {
    title: "The leader trades privately",
    body: "A trader you choose runs the strategy. Their trades happen inside the pool, so nobody can see the positions, copy them or trade against them.",
  },
  {
    title: "The share price is proven",
    body: "The vault only accepts a new share price when it comes with a proof that it matches the real holdings. You can trust the number without seeing the portfolio.",
  },
];

const PRIVATE = [
  "What the vault holds",
  "Each trade the leader makes",
  "Who deposited, when they pay from a private balance",
];

const PUBLIC = [
  "The share price, with a proof behind it",
  "The vault's terms and fees",
  "Its track record over time",
];

export default function HomePage() {
  const { config } = useApp();
  const vault = privateVaultAddress(config.network, process.env.NEXT_PUBLIC_PRIVATE_VAULT_ADDRESS);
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
            Copy a good trader without showing the world your trades.
          </h1>
          <p className="text-ink-2 mt-5 max-w-xl text-base leading-relaxed">
            Veilfund is copy-trading vaults on Starknet. Any trader can open a vault and lead it, and you pick
            the one you want to follow. In private vaults the holdings and trades stay hidden in
            Starknet&apos;s STRK20 privacy pool, and the share price is backed by a proof.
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
          On a normal vault every position is public, so anyone can copy the trader for free or front-run
          their next move. Veilfund keeps the parts that need to be secret private, and keeps the parts you
          need to trust public.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <ListCard title="Stays private" items={PRIVATE} tone="private" />
          <ListCard title="Stays public" items={PUBLIC} tone="public" />
        </div>
      </Section>

      <Section eyebrow="Built on Starknet" title="Uses the real STRK20 privacy pool.">
        <div className="border-line bg-surface grid gap-6 rounded-[3px] border p-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <p className="text-ink-2 max-w-2xl leading-relaxed">
            Veilfund doesn&apos;t run its own mixer. It holds its funds as notes in Starknet&apos;s STRK20
            privacy pool, the same pool any Starknet user can shield tokens in. The vault adds the
            copy-trading rules and the proven share price on top.
          </p>
          <dl className="space-y-2 font-mono text-xs">
            <AddressRow
              label="Vault"
              href={vault ? contractUrl(config.network, vault) : undefined}
              address={vault}
            />
            <AddressRow label="Pool" href={contractUrl(config.network, pool)} address={pool} />
          </dl>
        </div>
      </Section>

      <Section eyebrow="Where it stands" title="Here's what works today and what's still mocked.">
        <ul className="border-line bg-surface divide-line divide-y rounded-[3px] border">
          {config.factoryAddress ? (
            <StatusRow tag="Live" tone="live">
              Anyone can open a public vault from the factory and lead it. Followers compare and join vaults
              from Explore.
            </StatusRow>
          ) : (
            <StatusRow tag="Waiting" tone="waiting">
              The vault factory that lets anyone open and lead a vault is built and tested, and goes live on
              Sepolia next.
            </StatusRow>
          )}
          <StatusRow tag="Live" tone="live">
            The private vault is deployed on Sepolia against the real STRK20 pool. Deposit, snapshot and the
            vault terms all work on chain.
          </StatusRow>
          <StatusRow tag="Waiting" tone="waiting">
            Share price proofs need access to Starknet&apos;s prover. Until the first proven price lands, new
            deposits into the private vault stay off. Private vaults are deployed one at a time until then.
          </StatusRow>
          <StatusRow tag="Mocked" tone="mocked">
            On testnet the swaps and token prices are mocks. A real DEX adapter and live Pragma prices are
            next.
          </StatusRow>
        </ul>
      </Section>

      <section className="border-line bg-ink mt-16 flex flex-col items-start justify-between gap-6 rounded-[3px] border p-8 text-white sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-semibold">Find a vault to follow.</h2>
          <p className="mt-1 text-white/70">
            Connect a Starknet wallet on Sepolia to compare leaders, their terms and their track record.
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
    { label: "Your private deposit", seen: "Note in the pool" },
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

function AddressRow({ label, address, href }: { label: string; address: string; href?: string }) {
  return (
    <div className="flex gap-3">
      <dt className="text-muted w-10">{label}</dt>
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
