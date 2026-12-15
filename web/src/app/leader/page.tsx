"use client";

import { Card } from "@/components/ui";
import { HoldingsTable } from "@/components/vault/holdings-table";
import { TradeForm } from "@/components/vault/trade-form";
import { VaultGate } from "@/components/vault/vault-gate";

export default function LeaderPage() {
  return (
    <VaultGate>
      {(vault) => (
        <div className="grid gap-6 md:grid-cols-[3fr_2fr]">
          <HoldingsTable vault={vault} />
          <Card title="Rebalance the vault">
            <TradeForm vault={vault} />
          </Card>
        </div>
      )}
    </VaultGate>
  );
}
