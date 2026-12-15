"use client";

import { useState } from "react";

import { Card } from "@/components/ui";
import { DepositForm } from "@/components/vault/deposit-form";
import { RedeemForm } from "@/components/vault/redeem-form";
import { TestFaucet } from "@/components/vault/test-faucet";
import type { VaultOverview } from "@/lib/vault-client";

const TABS = ["Deposit", "Withdraw"] as const;

export function InvestPanel({ vault }: { vault: VaultOverview }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Deposit");
  return (
    <Card flush>
      <div role="tablist" className="border-line flex gap-6 border-b px-4">
        {TABS.map((name) => (
          <button
            key={name}
            role="tab"
            type="button"
            aria-selected={tab === name}
            onClick={() => setTab(name)}
            className={`-mb-px h-10 border-b-2 ${
              tab === name
                ? "border-accent text-ink font-medium"
                : "text-ink-2 hover:text-ink border-transparent"
            }`}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="p-4">
        {tab === "Deposit" ? <DepositForm vault={vault} /> : <RedeemForm vault={vault} />}
        <TestFaucet vault={vault} />
      </div>
    </Card>
  );
}
