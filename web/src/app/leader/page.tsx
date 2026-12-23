"use client";

import Link from "next/link";

import { useApp, VaultScope } from "@/components/providers";
import { PageTitle } from "@/components/page-title";
import { buttonPrimary, Card, Notice } from "@/components/ui";
import { LeadGuide } from "@/components/vault/lead-guide";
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
    <div className="mx-auto max-w-3xl space-y-6">
      <PageTitle
        title="Lead a vault"
        action={
          <Link href="/create" className={buttonPrimary}>
            Create a vault
          </Link>
        }
      >
        Any wallet can open a vault and lead it. Lock your own stake, keep the NAV fresh and keep an eye on
        withdrawals.
      </PageTitle>

      <LeadGuide open={!address || led.data?.length === 0} />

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
            <Link href="/create" className="text-ink underline underline-offset-4">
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
                    <Link
                      href={`/vaults/${summary.address}`}
                      className="group text-ink-2 hover:text-ink inline-flex items-center gap-1 text-sm transition-colors"
                    >
                      Vault page
                      <span
                        aria-hidden="true"
                        className="transition-transform duration-300 group-hover:translate-x-0.5"
                      >
                        →
                      </span>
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
