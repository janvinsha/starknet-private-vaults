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
    <Card>
      <div role="tablist" className="mb-5 grid grid-cols-2 rounded-lg bg-slate-100 p-1">
        {TABS.map((name) => (
          <button
            key={name}
            role="tab"
            type="button"
            aria-selected={tab === name}
            onClick={() => setTab(name)}
            className={`rounded-md py-1.5 text-sm font-medium ${tab === name ? "bg-white shadow-sm" : "text-slate-600"}`}
          >
            {name}
          </button>
        ))}
      </div>
      {tab === "Deposit" ? <DepositForm vault={vault} /> : <RedeemForm vault={vault} />}
      <TestFaucet vault={vault} />
    </Card>
  );
}
