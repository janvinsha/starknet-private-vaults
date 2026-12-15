"use client";

import { HoldingsTable } from "@/components/vault/holdings-table";
import { InvestPanel } from "@/components/vault/invest-panel";
import { VaultGate } from "@/components/vault/vault-gate";
import { VaultStats, VaultTitle } from "@/components/vault/vault-stats";
import { VaultTerms } from "@/components/vault/vault-terms";

export default function InvestPage() {
  return (
    <VaultGate>
      {(vault) => (
        <>
          <VaultTitle vault={vault} />
          <VaultStats vault={vault} />
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="space-y-5">
              <HoldingsTable vault={vault} />
              <VaultTerms vault={vault} />
            </div>
            <InvestPanel vault={vault} />
          </div>
        </>
      )}
    </VaultGate>
  );
}
