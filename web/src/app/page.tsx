"use client";

import { HoldingsTable } from "@/components/vault/holdings-table";
import { InvestPanel } from "@/components/vault/invest-panel";
import { VaultGate } from "@/components/vault/vault-gate";
import { VaultStats } from "@/components/vault/vault-stats";

export default function InvestPage() {
  return (
    <VaultGate>
      {(vault) => (
        <>
          <VaultStats vault={vault} />
          <div className="grid gap-6 md:grid-cols-[3fr_2fr]">
            <HoldingsTable vault={vault} />
            <InvestPanel vault={vault} />
          </div>
        </>
      )}
    </VaultGate>
  );
}
