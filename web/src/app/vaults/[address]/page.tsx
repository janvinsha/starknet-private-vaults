"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { validateAndParseAddress } from "starknet";

import { useApp, VaultScope } from "@/components/providers";
import { Card, Notice } from "@/components/ui";
import { HoldingsTable } from "@/components/vault/holdings-table";
import { InvestPanel } from "@/components/vault/invest-panel";
import { TradeForm } from "@/components/vault/trade-form";
import { VaultGate } from "@/components/vault/vault-gate";
import { VaultStats, VaultTitle } from "@/components/vault/vault-stats";
import { VaultTerms } from "@/components/vault/vault-terms";
import { useWallet } from "@/components/wallet/wallet-provider";
import type { VaultOverview } from "@/lib/vault-client";

function parseAddress(value: unknown): string | null {
  try {
    const address = validateAndParseAddress(String(value ?? ""));
    return BigInt(address) === 0n ? null : address;
  } catch {
    return null;
  }
}

export default function VaultPage() {
  const params = useParams<{ address: string }>();
  const address = parseAddress(params.address);
  const { factory } = useApp();
  const known = useQuery({
    queryKey: ["vault", "is-factory-vault", factory?.address ?? "", address ?? ""],
    enabled: Boolean(factory && address),
    queryFn: () => factory!.isVault(address!),
  });

  return (
    <div className="space-y-4">
      <Link href="/vaults" className="text-ink-2 hover:text-ink text-sm">
        ← All vaults
      </Link>
      {!address ? (
        <Notice tone="error">That isn&apos;t a Starknet address.</Notice>
      ) : (
        <>
          {known.data === false && (
            <Notice tone="warning">
              This contract wasn&apos;t created by the Veilfund factory. Check the address before you deposit.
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

function VaultDetail({ vault }: { vault: VaultOverview }) {
  const { address } = useWallet();
  const isLeader = Boolean(address && BigInt(address) === BigInt(vault.leader));
  return (
    <>
      <VaultTitle vault={vault} />
      {isLeader && (
        <Notice tone="success">
          You lead this vault. Your trades below move everyone&apos;s money in it, within the slippage limit.
          {vault.leaderShares === 0n &&
            " Followers can see your own stake, so deposit into your vault to show you have money in it too."}
        </Notice>
      )}
      <VaultStats vault={vault} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <HoldingsTable vault={vault} />
          <VaultTerms vault={vault} />
        </div>
        <div className="space-y-5">
          <InvestPanel vault={vault} />
          {isLeader && (
            <Card title="Trade as leader">
              <TradeForm vault={vault} />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
