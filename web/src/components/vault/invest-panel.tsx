"use client";

import { useState } from "react";

import { Card } from "@/components/ui";
import { DepositForm } from "@/components/vault/deposit-form";
import { TestFaucet } from "@/components/vault/test-faucet";
import { WithdrawForm } from "@/components/vault/withdraw-form";
import type { VaultSummary } from "@/lib/vault";

const TABS = ["Deposit", "Withdraw"] as const;

export function InvestPanel({ vault }: { vault: VaultSummary }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>(vault.flags.escapeMode ? "Withdraw" : "Deposit");
  return (
    <Card flush>
      <div className="px-4 pt-4">
        <div role="tablist" className="bg-paper relative grid grid-cols-2 rounded-full p-1">
          <span
            aria-hidden="true"
            className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.06),0_4px_10px_-4px_rgb(0_0_0/0.12)] transition-transform duration-500 ease-[var(--ease-spring)]"
            style={{ transform: `translateX(${TABS.indexOf(tab) * 100}%)` }}
          />
          {TABS.map((name) => (
            <button
              key={name}
              role="tab"
              type="button"
              aria-selected={tab === name}
              onClick={() => setTab(name)}
              className={`relative h-9 rounded-full text-sm transition-colors duration-200 ${
                tab === name ? "text-ink font-medium" : "text-ink-2 hover:text-ink"
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="p-4">
        <div key={tab} className="animate-pop-in">
          {tab === "Deposit" ? <DepositForm vault={vault} /> : <WithdrawForm vault={vault} />}
        </div>
        <TestFaucet asset={vault.asset} />
      </div>
    </Card>
  );
}
