"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useReadyToTransact } from "@/components/network-guard";
import { useApp, useVaultClient } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { AmountInput, Button, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useDebounced } from "@/hooks/use-debounced";
import { useTransaction } from "@/hooks/use-transaction";
import { usePosition } from "@/hooks/use-vault";
import { formatUnits, parseUnits, toInputValue } from "@/lib/format";
import {
  STRK20_CONTRACTS,
  privateDepositActions,
  runStrk20,
  shadowAccount,
  supportsStrk20,
} from "@/lib/strk20";
import type { VaultSummary } from "@/lib/vault";
import { withSlippage } from "@/lib/vault-math";

/** Protects the depositor if the price moves between preview and inclusion. */
const DEPOSIT_TOLERANCE_BPS = 50;

/** Why deposits are closed right now, or null when they are open. */
export function depositsClosed(vault: VaultSummary): string | null {
  if (vault.flags.escapeMode) return "The vault is in escape mode. It only pays out now.";
  if (vault.record.checkpoints > 0n && !vault.flags.navFresh) {
    return "The vault's NAV proof is overdue, so deposits wait until the guardian proves a fresh one.";
  }
  return null;
}

export function DepositForm({ vault }: { vault: VaultSummary }) {
  const { config, provider } = useApp();
  const client = useVaultClient();
  const { address, account } = useWallet();
  const ready = useReadyToTransact();
  const position = usePosition();
  const tx = useTransaction();
  const [text, setText] = useState("");
  const [privately, setPrivately] = useState(false);
  const [privateState, setPrivateState] = useState<{ busy: boolean; message: string | null; error: boolean }>(
    { busy: false, message: null, error: false },
  );

  const { asset } = vault;
  const amount = parseUnits(text, asset.decimals);
  const debounced = useDebounced(amount);
  const preview = useQuery({
    queryKey: ["vault", client.address, "preview-deposit", debounced?.toString()],
    queryFn: () => client.previewDeposit(debounced!),
    enabled: debounced !== null && debounced > 0n,
  });

  const closed = depositsClosed(vault);
  const strk20 = supportsStrk20(account);
  const anonymizer = STRK20_CONTRACTS[config.network].shadowAnonymizer;
  const balance = position.data?.assetBalance ?? 0n;
  const problem =
    text === ""
      ? null
      : amount === null
        ? "Enter a valid amount."
        : amount === 0n
          ? "Enter an amount above zero."
          : !privately && amount > balance
            ? `You have ${formatUnits(balance, asset.decimals)} ${asset.symbol} in this account.`
            : null;
  const expected = preview.data;
  const busy = tx.busy || privateState.busy;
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
    if (!privately) {
      if (await tx.send(client.depositCalls(asset.address, amount, address, minShares))) setText("");
      return;
    }
    if (!strk20 || !anonymizer) return;
    setPrivateState({ busy: true, message: "Confirm the private deposit in your wallet.", error: false });
    try {
      const shadow = await shadowAccount(account, provider, anonymizer);
      const actions = privateDepositActions(asset.address, amount, shadow.address, (receiver) =>
        client.depositCalls(asset.address, amount, receiver, minShares),
      );
      const hash = await runStrk20(account, actions);
      setPrivateState({
        busy: false,
        message: `Private deposit sent (${hash.slice(0, 10)}…). Your shares are held by your app account ${shadow.address.slice(0, 10)}…`,
        error: false,
      });
      setText("");
    } catch (cause) {
      setPrivateState({
        busy: false,
        message: cause instanceof Error ? cause.message : String(cause),
        error: true,
      });
    }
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
        onMax={address && !privately ? () => setText(toInputValue(balance, asset.decimals)) : undefined}
        disabled={busy}
      />
      <p className="text-ink-2 text-[13px]">
        {problem ??
          (expected !== undefined && amount
            ? `You receive about ${formatUnits(expected, vault.shareDecimals)} ${vault.symbol}, priced at the latest proven NAV, after the entry fee.`
            : `In this account: ${address ? formatUnits(balance, asset.decimals) : "—"} ${asset.symbol}`)}
      </p>
      {strk20 && anonymizer ? (
        <label className="text-ink-2 flex items-start gap-2 text-[13px]">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={privately}
            onChange={(e) => setPrivately(e.target.checked)}
            disabled={busy}
          />
          <span>
            Pay from my private STRK20 {asset.symbol}. The deposit goes through a shadow account only your
            wallet can link to you, and the shares stay there.
          </span>
        </label>
      ) : (
        <p className="text-muted text-xs">
          Share balances are public. To keep your stake unlinked from you, deposit from a fresh account, or
          use a wallet with STRK20 support to pay from private notes.
        </p>
      )}
      <Button className="w-full" onClick={submit} disabled={!canSubmit}>
        {!address ? "Connect a wallet to deposit" : privately ? "Deposit privately" : "Deposit"}
      </Button>
      <TransactionStatus state={tx.state} successText="Deposit confirmed." />
      {privateState.message && (
        <Notice tone={privateState.error ? "error" : "info"}>{privateState.message}</Notice>
      )}
    </div>
  );
}
