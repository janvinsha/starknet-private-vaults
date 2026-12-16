"use client";

import Link from "next/link";
import { useState } from "react";

import { useReadyToTransact } from "@/components/network-guard";
import { useApp } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { Button, Card, Notice, fieldLabel } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useTransaction } from "@/hooks/use-transaction";
import { FACTORY_LIMITS, validateTerms, type VaultTerms } from "@/lib/factory-client";
import { shortAddress } from "@/lib/format";
import { percentToBps } from "@/lib/percent";

const input =
  "border-line-strong bg-surface text-ink focus:border-accent focus:ring-accent h-10 w-full rounded-[3px] border px-3 outline-none focus:ring-1 sm:h-9";

type Form = { name: string; symbol: string; entry: string; exit: string; yearly: string; slippage: string };

const START: Form = { name: "", symbol: "", entry: "0.5", exit: "0.5", yearly: "2", slippage: "1" };

function toTerms(form: Form): { terms: VaultTerms | null; problems: string[] } {
  const bps = {
    entry: percentToBps(form.entry),
    exit: percentToBps(form.exit),
    yearly: percentToBps(form.yearly),
    slippage: percentToBps(form.slippage),
  };
  const unreadable = Object.entries(bps)
    .filter(([, value]) => value === null)
    .map(([key]) => key);
  if (unreadable.length > 0) {
    return {
      terms: null,
      problems: ["Write each percentage as a number with at most two decimals, like 0.5."],
    };
  }
  const terms: VaultTerms = {
    name: form.name,
    symbol: form.symbol,
    fees: { entryFeeBps: bps.entry!, exitFeeBps: bps.exit!, managementFeeBps: bps.yearly! },
    maxSlippageBps: bps.slippage!,
  };
  return { terms, problems: validateTerms(terms) };
}

export default function CreateVaultPage() {
  const { factory, provider, config } = useApp();
  const { address } = useWallet();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  const [form, setForm] = useState<Form>(START);
  const [touched, setTouched] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const { terms, problems } = toTerms(form);

  const set = (key: keyof Form) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setForm((current) => ({ ...current, [key]: event.target.value }));
    setTouched(true);
  };

  async function create() {
    if (!factory || !terms || problems.length > 0) return;
    setCreated(null);
    const hash = await tx.send([factory.createVaultCall(terms)]);
    if (!hash) return;
    const receipt = await provider.getTransactionReceipt(hash);
    const events = "events" in receipt.value ? receipt.value.events : [];
    setCreated(factory.createdVault(events));
  }

  if (!factory) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <h1 className="text-ink text-lg font-semibold tracking-tight">Create a vault</h1>
        <Notice tone="warning">
          The vault factory isn&apos;t deployed on Starknet {config.network} yet, so new vaults can&apos;t be
          created here. Once it is, set NEXT_PUBLIC_VAULT_FACTORY_ADDRESS and this page opens.
        </Notice>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <h1 className="text-ink text-lg font-semibold tracking-tight">Create a vault</h1>
        <p className="text-ink-2 mt-0.5 text-sm">
          Your wallet becomes the leader. You trade, followers copy every trade pro rata, and the fees go to
          you. These terms are fixed once the vault exists, so followers know they can&apos;t change under
          them.
        </p>
      </div>

      {created ? (
        <Card title="Your vault is live">
          <div className="space-y-3 text-sm">
            <p className="text-ink-2">
              {form.name.trim()} is at <span className="text-ink font-mono">{shortAddress(created)}</span> and
              you lead it. Deposit into it first so followers can see you have your own money in.
            </p>
            <Link
              href={`/vaults/${created}`}
              className="bg-accent hover:bg-accent-ink inline-flex h-10 items-center rounded-[3px] px-3.5 font-medium text-white sm:h-9"
            >
              Open your vault
            </Link>
          </div>
        </Card>
      ) : (
        <Card>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              setTouched(true);
              void create();
            }}
          >
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <div>
                <label htmlFor="vault-name" className={fieldLabel}>
                  Vault name
                </label>
                <input
                  id="vault-name"
                  className={input}
                  value={form.name}
                  onChange={set("name")}
                  maxLength={FACTORY_LIMITS.maxNameLength}
                  placeholder="Blue chip rotation"
                />
              </div>
              <div>
                <label htmlFor="vault-symbol" className={fieldLabel}>
                  Share symbol
                </label>
                <input
                  id="vault-symbol"
                  className={`${input} font-mono`}
                  value={form.symbol}
                  onChange={set("symbol")}
                  maxLength={FACTORY_LIMITS.maxSymbolLength}
                  placeholder="vBLUE"
                />
              </div>
            </div>

            <fieldset>
              <legend className={fieldLabel}>Fees, up to {FACTORY_LIMITS.maxFeeBps / 100}% each</legend>
              <div className="grid grid-cols-3 gap-3">
                <PercentField id="fee-entry" label="On deposit" value={form.entry} onChange={set("entry")} />
                <PercentField id="fee-exit" label="On withdrawal" value={form.exit} onChange={set("exit")} />
                <PercentField id="fee-yearly" label="Per year" value={form.yearly} onChange={set("yearly")} />
              </div>
            </fieldset>

            <PercentField
              id="slippage"
              label={`Max slippage per trade against the oracle, up to ${FACTORY_LIMITS.maxSlippageBps / 100}%`}
              value={form.slippage}
              onChange={set("slippage")}
            />

            {touched && problems.length > 0 && (
              <Notice tone="warning">
                {problems.map((problem) => (
                  <span key={problem} className="block">
                    {problem}
                  </span>
                ))}
              </Notice>
            )}

            <Button
              type="submit"
              className="w-full"
              disabled={!address || !ready || tx.busy || problems.length > 0}
            >
              {address ? "Create vault" : "Connect a wallet to create a vault"}
            </Button>
            <TransactionStatus state={tx.state} successText="Vault created." />
            {tx.state.status === "success" && !created && (
              <Notice tone="warning">
                The vault was created but its address wasn&apos;t in the receipt. It&apos;s listed under{" "}
                <Link href="/leader" className="underline">
                  Lead
                </Link>
                .
              </Notice>
            )}
          </form>
        </Card>
      )}
    </div>
  );
}

function PercentField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className={fieldLabel}>
        {label}
      </label>
      <div className="border-line-strong focus-within:border-accent flex h-10 rounded-[3px] border sm:h-9">
        <input
          id={id}
          inputMode="decimal"
          className="min-w-0 flex-1 bg-transparent px-3 font-mono outline-none"
          value={value}
          onChange={onChange}
        />
        <span className="border-line text-muted flex items-center border-l px-2.5 font-mono text-xs">%</span>
      </div>
    </div>
  );
}
