"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useReadyToTransact } from "@/components/network-guard";
import { useVaultClient } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { AmountInput, Button, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useDebounced } from "@/hooks/use-debounced";
import { useTransaction } from "@/hooks/use-transaction";
import { usePosition } from "@/hooks/use-vault";
import { formatUnits, parseUnits, toInputValue } from "@/lib/format";
import type { VaultSummary } from "@/lib/vault";
import { withSlippage } from "@/lib/vault-math";

/** Protects the depositor if the price moves between preview and inclusion. */
const DEPOSIT_TOLERANCE_BPS = 50;

/** Why deposits are closed right now, or null when they are open. */
export function depositsClosed(vault: VaultSummary): string | null {
  if (vault.flags.escapeMode) return "The vault is in escape mode. It only pays out now.";
  if (vault.record.checkpoints > 0n && !vault.flags.navFresh) {
    return "The vault's NAV proof is overdue, so deposits wait until a fresh one is proven.";
  }
  return null;
}

export function DepositForm({ vault }: { vault: VaultSummary }) {
  const client = useVaultClient();
  const { address } = useWallet();
  const ready = useReadyToTransact();
  const position = usePosition();
  const tx = useTransaction();
  const [text, setText] = useState("");

  const { asset } = vault;
  const amount = parseUnits(text, asset.decimals);
  const debounced = useDebounced(amount);
  const preview = useQuery({
    queryKey: ["vault", client.address, "preview-deposit", debounced?.toString()],
    queryFn: () => client.previewDeposit(debounced!),
    enabled: debounced !== null && debounced > 0n,
  });

  const closed = depositsClosed(vault);
  const balance = position.data?.assetBalance ?? 0n;
  const problem =
    text === ""
      ? null
      : amount === null
        ? "Enter a valid amount."
        : amount === 0n
          ? "Enter an amount above zero."
          : amount > balance
            ? `You have ${formatUnits(balance, asset.decimals)} ${asset.symbol} in this account.`
            : null;
  const expected = preview.data;
  const busy = tx.busy;
  const canSubmit =
    ready &&
    !closed &&
    !problem &&
    amount !== null &&
    amount > 0n &&
    expected !== undefined &&
    debounced === amount &&
    !busy;

  async function submit() {
    if (!canSubmit || !address || amount === null || expected === undefined) return;
    const minShares = withSlippage(expected, DEPOSIT_TOLERANCE_BPS);
    if (await tx.send(client.depositCalls(asset.address, amount, address, minShares))) setText("");
  }

  return (
    <div className="space-y-4">
      {closed && <Notice tone="warning">{closed}</Notice>}
      <AmountInput
        id="deposit-amount"
        label={`Deposit ${asset.symbol}`}
        unit={asset.symbol}
        value={text}
        onChange={setText}
        onMax={address ? () => setText(toInputValue(balance, asset.decimals)) : undefined}
        disabled={busy}
      />
      <p className="text-ink-2 text-[13px]">
        {problem ??
          (expected !== undefined && amount
            ? `You receive about ${formatUnits(expected, vault.shareDecimals)} ${vault.symbol}, priced at the latest proven NAV, after the entry fee.`
            : `In this account: ${address ? formatUnits(balance, asset.decimals) : "—"} ${asset.symbol}`)}
      </p>
      <p className="text-muted text-xs">
        Share balances are public. To keep your stake unlinked from you, deposit from a fresh account.
      </p>
      <Button className="w-full" onClick={submit} disabled={!canSubmit}>
        {address ? "Deposit" : "Connect a wallet to deposit"}
      </Button>
      <TransactionStatus state={tx.state} successText="Deposit confirmed." />
    </div>
  );
}
