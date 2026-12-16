"use client";

import Link from "next/link";

import { useApp } from "@/components/providers";
import { Amount, Card, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useExplorer } from "@/hooks/use-explorer";
import { contractUrl } from "@/lib/explorer";
import { formatBps, formatUnits, shortAddress } from "@/lib/format";

export default function LeadPage() {
  const { address } = useWallet();
  const { config, factory } = useApp();
  const explorer = useExplorer();
  const me = address ? BigInt(address) : null;
  const all = explorer.data?.vaults ?? [];
  const mine = me === null ? [] : all.filter((vault) => BigInt(vault.leader) === me);
  const privateVault = all.find((vault) => vault.kind === "private");

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-ink text-lg font-semibold tracking-tight">Lead a vault</h1>
          <p className="text-ink-2 mt-0.5 text-sm">
            Any wallet can open a vault and lead it. You set the fees once, trade from the vault&apos;s page,
            and followers copy every trade pro rata.
          </p>
        </div>
        <Link
          href="/create"
          className="bg-accent hover:bg-accent-ink inline-flex h-10 items-center rounded-[3px] px-3.5 text-sm font-medium text-white sm:h-9"
        >
          Create a vault
        </Link>
      </div>

      <Card title="Vaults you lead" flush>
        {!address ? (
          <p className="text-ink-2 p-4 text-sm">Connect your wallet to see the vaults you lead.</p>
        ) : !factory ? (
          <p className="text-ink-2 p-4 text-sm">
            The vault factory isn&apos;t live on this network yet, so there are no vaults to lead here.
          </p>
        ) : explorer.isPending ? (
          <p className="text-muted p-4 font-mono text-xs">Reading vaults…</p>
        ) : explorer.isError ? (
          <div className="p-4">
            <Notice tone="error">Could not list vaults. Try again in a moment.</Notice>
          </div>
        ) : mine.length === 0 ? (
          <p className="text-ink-2 p-4 text-sm">
            You don&apos;t lead a vault yet.{" "}
            <Link href="/create" className="text-accent-ink underline">
              Create one
            </Link>{" "}
            and it shows up here.
          </p>
        ) : (
          <ul className="divide-line divide-y">
            {mine.map((vault) => (
              <li key={vault.address} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-ink font-medium break-words">{vault.name}</p>
                  <p className="text-ink-2 text-xs">
                    <Amount
                      value={formatUnits(vault.totalAssets, vault.asset.decimals, 2)}
                      unit={vault.asset.symbol}
                    />{" "}
                    in the vault · your stake{" "}
                    <Amount
                      value={formatUnits(vault.leaderStake, vault.asset.decimals, 2)}
                      unit={vault.asset.symbol}
                    />{" "}
                    · fees {formatBps(vault.fees.entryFeeBps)} / {formatBps(vault.fees.exitFeeBps)} /{" "}
                    {formatBps(vault.fees.managementFeeBps)}
                  </p>
                </div>
                <Link
                  href={vault.href}
                  className="border-line-strong text-ink hover:bg-paper inline-flex h-10 items-center rounded-[3px] border px-3 text-sm font-medium sm:h-9"
                >
                  Trade and manage
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Leading the private vault">
        <div className="text-ink-2 space-y-2 text-sm leading-relaxed">
          <p>
            Private vaults trade inside the STRK20 pool, so a trade needs the leader&apos;s and the
            guardian&apos;s trading keys and a fresh proven share price. That can&apos;t run from a browser
            wallet yet: the keys live in the deploy script and the proof needs Starknet&apos;s prover.
          </p>
          {privateVault && (
            <p>
              The private vault on {config.network} is led by{" "}
              <a
                href={contractUrl(config.network, privateVault.leader)}
                target="_blank"
                rel="noreferrer"
                className="text-ink font-mono hover:underline"
              >
                {shortAddress(privateVault.leader)}
              </a>
              {me !== null && BigInt(privateVault.leader) === me ? ", which is your wallet." : "."}
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}
