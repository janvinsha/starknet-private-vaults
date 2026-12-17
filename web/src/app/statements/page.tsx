"use client";

import { useMutation } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { useApp } from "@/components/providers";
import { Button, Card, Notice, fieldLabel } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { describeError } from "@/lib/errors";
import { parseAddress } from "@/lib/felt";
import { formatBps, formatUnits, shortAddress } from "@/lib/format";
import { depositorStatement } from "@/lib/metrics";
import { VaultClient } from "@/lib/vault";

const input =
  "border-line-strong bg-surface text-ink focus:border-accent focus:ring-accent h-10 w-full rounded-[3px] border px-3 font-mono outline-none focus:ring-1 sm:h-9";
const dateOf = (seconds: bigint) =>
  new Date(Number(seconds) * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

export default function StatementsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-ink text-lg font-semibold tracking-tight">Depositor statements</h1>
        <p className="text-ink-2 mt-0.5 text-sm">
          Share balances and every proven NAV are public, so anyone can rebuild what a depositor&apos;s shares
          were worth at each proof, with no key and without trusting the leader. It runs in your browser
          against Starknet.
        </p>
      </div>
      <StatementCheck />
    </div>
  );
}

function StatementCheck() {
  const { provider } = useApp();
  const { address } = useWallet();
  const [vault, setVault] = useState("");
  const [holder, setHolder] = useState("");
  const statement = useMutation({
    mutationFn: async ({ vaultText, holderText }: { vaultText: string; holderText: string }) => {
      const vaultAddress = parseAddress(vaultText);
      const holderAddress = parseAddress(holderText);
      if (!vaultAddress) throw new Error("The vault address isn't a Starknet address.");
      if (!holderAddress) throw new Error("The holder address isn't a Starknet address.");
      const client = new VaultClient(vaultAddress, provider);
      const summary = await client.summary();
      // Withdrawal count 0: only the shares the holder still holds, not ones queued for payout.
      const [checkpoints, position] = await Promise.all([
        client.checkpoints(),
        client.position(holderAddress, summary.asset.address, 0n),
      ]);
      return {
        summary,
        holder: holderAddress,
        statement: depositorStatement(position.shares, checkpoints, summary.fees.exitFeeBps),
        shares: position.shares,
      };
    },
  });

  return (
    <Card title="Rebuild a depositor statement">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="statement-vault" className={fieldLabel}>
              Vault address
            </label>
            <input
              id="statement-vault"
              className={input}
              value={vault}
              onChange={(e) => setVault(e.target.value)}
              placeholder="0x…"
            />
          </div>
          <div>
            <label htmlFor="statement-holder" className={fieldLabel}>
              Holder address
            </label>
            <input
              id="statement-holder"
              className={input}
              value={holder}
              onChange={(e) => setHolder(e.target.value)}
              placeholder={address ?? "0x…"}
            />
          </div>
        </div>
        <Button
          onClick={() => statement.mutate({ vaultText: vault, holderText: holder.trim() || address || "" })}
          disabled={!vault.trim() || (!holder.trim() && !address) || statement.isPending}
        >
          {statement.isPending ? "Reading…" : "Build the statement"}
        </Button>
        <p className="text-muted text-xs">
          Counts the shares the holder holds now. Shares already queued in a withdrawal request are not
          included.
        </p>
        {statement.isError && <Notice tone="error">{describeError(statement.error)}</Notice>}
        {statement.data &&
          (() => {
            const { summary: s, statement: st, shares } = statement.data;
            if (shares === 0n)
              return (
                <Notice>
                  {shortAddress(statement.data.holder)} holds no {s.symbol}.
                </Notice>
              );
            if (!st)
              return (
                <Notice>
                  {s.name} has no proven NAV yet, so there is nothing to value the shares against.
                </Notice>
              );
            return (
              <Result ok>
                <p>
                  {shortAddress(statement.data.holder)} holds {formatUnits(shares, s.shareDecimals)}{" "}
                  {s.symbol} of {s.name}, worth {formatUnits(st.value, s.asset.decimals)} {s.asset.symbol} at
                  the latest proven NAV after the exit fee. Share price {st.returnBps >= 0 ? "+" : ""}
                  {formatBps(st.returnBps)} since the first proof.
                </p>
                <ul className="mt-2 font-mono text-xs">
                  {[...st.history].reverse().map((h) => (
                    <li key={h.epoch.toString()}>
                      Epoch {h.epoch.toString()} · {dateOf(h.timestamp)} ·{" "}
                      {formatUnits(h.value, s.asset.decimals)} {s.asset.symbol}
                    </li>
                  ))}
                </ul>
              </Result>
            );
          })()}
      </div>
    </Card>
  );
}

function Result({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <Notice tone={ok ? "success" : "error"}>{children}</Notice>;
}
