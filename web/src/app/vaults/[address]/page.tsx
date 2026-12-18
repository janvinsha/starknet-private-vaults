"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";

import { useApp, VaultScope } from "@/components/providers";
import { Reveal } from "@/components/motion";
import { Notice } from "@/components/ui";
import { InvestPanel } from "@/components/vault/invest-panel";
import { LeaderPanel } from "@/components/vault/leader-panel";
import { NavHistory } from "@/components/vault/nav-history";
import { StatementCard } from "@/components/vault/statement";
import { VaultGate } from "@/components/vault/vault-gate";
import { VaultStats, VaultTitle } from "@/components/vault/vault-stats";
import { VaultTerms } from "@/components/vault/vault-terms";
import { useWallet } from "@/components/wallet/wallet-provider";
import { parseAddress, sameAddress } from "@/lib/felt";
import type { VaultSummary } from "@/lib/vault";

export default function VaultPage() {
  const params = useParams<{ address: string }>();
  const address = parseAddress(String(params.address ?? ""));
  const { factory } = useApp();
  const known = useQuery({
    queryKey: ["vault", "is-factory-vault", factory?.address ?? "", address ?? ""],
    enabled: Boolean(factory && address),
    queryFn: () => factory!.isVault(address!),
  });

  return (
    <div className="space-y-6">
      <Link
        href="/vaults"
        className="group text-ink-2 hover:text-ink inline-flex items-center gap-1.5 text-sm transition-colors"
      >
        <span aria-hidden="true" className="transition-transform duration-300 group-hover:-translate-x-0.5">
          ←
        </span>
        All vaults
      </Link>
      {!address ? (
        <Notice tone="error">That isn&apos;t a Starknet address.</Notice>
      ) : (
        <>
          {(known.data === false || (!factory && address)) && (
            <Notice tone="warning">
              {factory
                ? "This contract wasn't created by the Veilfund factory. Check the address before you deposit."
                : "There is no Veilfund factory on this network to vouch for this contract. Check the address before you deposit."}
            </Notice>
          )}
          <VaultScope address={address}>
            <VaultGate>{(vault) => <VaultDetail vault={vault} />}</VaultGate>
          </VaultScope>
        </>
      )}
    </div>
  );
}

function VaultDetail({ vault }: { vault: VaultSummary }) {
  const { address } = useWallet();
  const isLeader = Boolean(address && sameAddress(address, vault.leader));
  return (
    <>
      <VaultTitle vault={vault} />
      <VaultStats vault={vault} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Reveal className="min-w-0 space-y-5">
          <NavHistory vault={vault} />
          <VaultTerms vault={vault} />
        </Reveal>
        <div className="min-w-0 space-y-5">
          <InvestPanel vault={vault} />
          <StatementCard vault={vault} />
          {isLeader && <LeaderPanel vault={vault} />}
        </div>
      </div>
    </>
  );
}
