"use client";

import { Card } from "@/components/ui";
import { HoldingsTable } from "@/components/vault/holdings-table";
import { TradeForm } from "@/components/vault/trade-form";
import { VaultGate } from "@/components/vault/vault-gate";
import { VaultTitle } from "@/components/vault/vault-stats";

export default function LeaderPage() {
  return (
    <VaultGate>
      {(vault) => (
        <>
          <VaultTitle vault={vault} />
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
            <HoldingsTable vault={vault} />
            <Card title="Swap">
              <TradeForm vault={vault} />
            </Card>
          </div>
        </>
      )}
    </VaultGate>
  );
}
