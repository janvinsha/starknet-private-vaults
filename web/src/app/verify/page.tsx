"use client";

import { useMutation } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { useApp } from "@/components/providers";
import { Button, Card, Notice, fieldLabel } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { checkDisclosure, parseDisclosure } from "@/lib/disclosure";
import { describeError } from "@/lib/errors";
import { blockUrl } from "@/lib/explorer";
import { parseAddress } from "@/lib/felt";
import { formatBps, formatUnits, shortAddress } from "@/lib/format";
import { depositorStatement } from "@/lib/metrics";
import { VaultClient, tokenInfo } from "@/lib/vault";

const input =
  "border-line-strong bg-surface text-ink focus:border-accent focus:ring-accent h-10 w-full rounded-[3px] border px-3 font-mono outline-none focus:ring-1 sm:h-9";
const dateOf = (seconds: bigint) =>
  new Date(Number(seconds) * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

export default function VerifyPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-ink text-lg font-semibold tracking-tight">Verify with a viewing key</h1>
        <p className="text-ink-2 mt-0.5 text-sm">
          A vault&apos;s holdings are private, but every proven NAV commits to them. Check what a leader
          disclosed to you, or rebuild any depositor&apos;s statement from the proven record. Everything runs
          in your browser against Starknet.
        </p>
      </div>
      <DisclosureCheck />
      <StatementCheck />
      <Card title="How viewing keys work here">
        <div className="text-ink-2 space-y-2 text-sm leading-relaxed">
          <p>
            Each NAV proof publishes a commitment to the vault&apos;s amount of every token, mixed with a
            secret salt. The leader can give an auditor the amounts and the salt for one epoch. The auditor
            checks them here: the right amounts match the commitment on chain, and any other amounts
            can&apos;t. Nobody else learns anything.
          </p>
          <p>
            This sits beside the STRK20 pool&apos;s own viewing key, which the vault registers with the pool
            so the pool&apos;s auditor can read its notes directly.
          </p>
          <p>
            Depositor statements need no key: share balances and every proven NAV are public, so a statement
            is the same arithmetic the vault does when it pays out.
          </p>
        </div>
      </Card>
    </div>
  );
}

function DisclosureCheck() {
  const { provider, config } = useApp();
  const [text, setText] = useState("");
  const check = useMutation({
    mutationFn: async (raw: string) => {
      const disclosure = parseDisclosure(raw);
      const client = new VaultClient(disclosure.vault, provider);
      const [checkpoints, summary] = await Promise.all([client.checkpoints(), client.summary()]);
      const result = checkDisclosure(disclosure, client.address, checkpoints);
      const tokens = await Promise.all(disclosure.holdings.map((h) => tokenInfo(provider, h.token)));
      return {
        disclosure,
        result,
        tokens,
        vault: { address: client.address, name: summary.name, asset: summary.asset },
      };
    },
  });

  return (
    <Card title="Check a holdings disclosure">
      <div className="space-y-3">
        <div>
          <label htmlFor="disclosure" className={fieldLabel}>
            Paste the disclosure the leader shared with you
          </label>
          <textarea
            id="disclosure"
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder='{"vault": "0x…", "epoch": "3", "holdings": [{"token": "0x…", "amount": "…"}], "salt": "0x…"}'
            className="border-line-strong bg-surface text-ink focus:border-accent w-full rounded-[3px] border p-3 font-mono text-xs outline-none"
          />
        </div>
        <Button onClick={() => check.mutate(text)} disabled={!text.trim() || check.isPending}>
          {check.isPending ? "Checking…" : "Check against the chain"}
        </Button>
        {check.isError && <Notice tone="error">{describeError(check.error)}</Notice>}
        {check.data && (
          <Result ok={check.data.result.ok}>
            {check.data.result.ok ? (
              <>
                <p>
                  These are exactly the holdings that {check.data.vault.name} committed to in its proven NAV
                  for epoch {check.data.disclosure.epoch}, taken at{" "}
                  <a
                    href={blockUrl(config.network, check.data.result.checkpoint.proofBlock)}
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    block {check.data.result.checkpoint.proofBlock.toString()}
                  </a>{" "}
                  on {dateOf(check.data.result.checkpoint.timestamp)}.
                </p>
                <ul className="mt-2 font-mono text-xs">
                  {check.data.disclosure.holdings.map((h, i) => (
                    <li key={h.token}>
                      {formatUnits(BigInt(h.amount), check.data.tokens[i]!.decimals)}{" "}
                      {check.data.tokens[i]!.symbol}
                    </li>
                  ))}
                </ul>
                <p className="mt-2">
                  Proven NAV for that epoch:{" "}
                  {formatUnits(check.data.result.checkpoint.nav, check.data.vault.asset.decimals)}{" "}
                  {check.data.vault.asset.symbol}.
                </p>
              </>
            ) : (
              <p>
                {check.data.result.reason === "no-checkpoint"
                  ? `Vault ${shortAddress(check.data.vault.address)} has no proven NAV for epoch ${check.data.disclosure.epoch}.`
                  : check.data.result.reason === "wrong-vault"
                    ? "The disclosure is for a different vault."
                    : `These amounts don't match what the vault committed to for epoch ${check.data.disclosure.epoch}. Treat the disclosure as wrong.`}
              </p>
            )}
          </Result>
        )}
      </div>
    </Card>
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
