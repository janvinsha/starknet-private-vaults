"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useReadyToTransact } from "@/components/network-guard";
import { useVaultClient } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { AmountInput, Button } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useDebounced } from "@/hooks/use-debounced";
import { useTransaction } from "@/hooks/use-transaction";
import { usePosition } from "@/hooks/use-vault";
import { formatUnits, parseUnits, toInputValue } from "@/lib/format";
import type { VaultOverview } from "@/lib/vault-client";
import { withSlippage } from "@/lib/vault-math";

/** Protects the depositor if the vault's value moves between preview and inclusion. */
const DEPOSIT_TOLERANCE_BPS = 50;

export function DepositForm({ vault }: { vault: VaultOverview }) {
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

  const balance = position.data?.assetBalance ?? 0n;
  const problem =
    text === ""
      ? null
      : amount === null
        ? "Enter a valid amount."
        : amount === 0n
          ? "Enter an amount above zero."
          : amount > balance
            ? `You have ${formatUnits(balance, asset.decimals)} ${asset.symbol}.`
            : null;
  const expected = preview.data;
  const canSubmit =
    ready &&
    !vault.paused &&
    !problem &&
    amount !== null &&
    amount > 0n &&
    expected !== undefined &&
    debounced === amount &&
    !tx.busy;

  async function submit() {
    if (!canSubmit || !address || amount === null || expected === undefined) return;
    const calls = client.depositCalls(
      asset.address,
      amount,
      address,
      withSlippage(expected, DEPOSIT_TOLERANCE_BPS),
      position.data?.assetAllowance ?? 0n,
    );
    if (await tx.send(calls)) setText("");
  }

  return (
    <div className="space-y-4">
      <AmountInput
        id="deposit-amount"
        label={`Deposit ${asset.symbol}`}
        unit={asset.symbol}
        value={text}
        onChange={setText}
        onMax={address ? () => setText(toInputValue(balance, asset.decimals)) : undefined}
        disabled={tx.busy}
      />
      <p className="text-ink-2 text-[13px]">
        {problem ??
          (expected !== undefined && amount
            ? `You receive about ${formatUnits(expected, vault.shareDecimals)} ${vault.symbol}, after the entry fee.`
            : `Wallet balance: ${address ? formatUnits(balance, asset.decimals) : "—"} ${asset.symbol}`)}
      </p>
      <Button className="w-full" onClick={submit} disabled={!canSubmit}>
        {!address ? "Connect a wallet to deposit" : vault.paused ? "Deposits are paused" : "Deposit"}
      </Button>
      <TransactionStatus state={tx.state} successText="Deposit confirmed." />
    </div>
  );
}
