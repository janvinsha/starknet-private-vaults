"use client";

import Link from "next/link";

import { useApp, VaultScope } from "@/components/providers";
import { Card, Notice } from "@/components/ui";
import { LeaderPanel } from "@/components/vault/leader-panel";
import { VaultGate } from "@/components/vault/vault-gate";
import { VaultTitle } from "@/components/vault/vault-stats";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useLedVaults } from "@/hooks/use-explorer";

export default function LeadPage() {
  const { address } = useWallet();
  const { factory } = useApp();
  const led = useLedVaults(address ?? null);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-ink text-lg font-semibold tracking-tight">Lead a vault</h1>
          <p className="text-ink-2 mt-0.5 text-sm">
            Any wallet can open a vault and lead it. Lock your own stake, open NAV epochs for the guardian to
            prove, and keep an eye on withdrawals.
          </p>
        </div>
        <Link
          href="/create"
          className="bg-accent hover:bg-accent-ink inline-flex h-10 items-center rounded-[3px] px-3.5 text-sm font-medium text-white sm:h-9"
        >
          Create a vault
        </Link>
      </div>

      {!address ? (
        <Notice>Connect your wallet to see the vaults you lead.</Notice>
      ) : !factory ? (
        <Notice tone="warning">
          The vault factory isn&apos;t live on this network yet, so there are no vaults to lead here.
        </Notice>
      ) : led.isPending ? (
        <p className="text-muted font-mono text-xs">Reading your vaults…</p>
      ) : led.isError ? (
        <Notice tone="error">Could not list your vaults. Try again in a moment.</Notice>
      ) : led.data.length === 0 ? (
        <Card>
          <p className="text-ink-2 text-sm">
            You don&apos;t lead a vault yet.{" "}
            <Link href="/create" className="text-accent-ink underline">
              Create one
            </Link>{" "}
            and it shows up here.
          </p>
        </Card>
      ) : (
        led.data.map((vault) => (
          <VaultScope key={vault} address={vault}>
            <VaultGate>
              {(summary) => (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <VaultTitle vault={summary} />
                    <Link href={`/vaults/${summary.address}`} className="text-accent-ink text-sm underline">
                      Vault page
                    </Link>
                  </div>
                  <LeaderPanel vault={summary} />
                </div>
              )}
            </VaultGate>
          </VaultScope>
        ))
      )}
    </div>
  );
}
