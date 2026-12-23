"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Call } from "starknet";

import { useReadyToTransact } from "@/components/network-guard";
import { useVaultClient } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { AmountInput, Button, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useDebounced } from "@/hooks/use-debounced";
import { useTransaction } from "@/hooks/use-transaction";
import { usePosition } from "@/hooks/use-vault";
import { formatUnits, parseUnits, toInputValue } from "@/lib/format";
import type { VaultSummary, WithdrawalRequest } from "@/lib/vault";
import { formatDuration } from "@/lib/vault-math";

const now = () => BigInt(Math.floor(Date.now() / 1000));

/**
 * Withdrawals are queued: the shares lock with the vault until the request is paid. If it waits past
 * the escape delay, the holder can switch the vault to escape mode, where every holder redeems a
 * slice of each token directly.
 */
export function WithdrawForm({ vault }: { vault: VaultSummary }) {
  const client = useVaultClient();
  const { address } = useWallet();
  const ready = useReadyToTransact();
  const position = usePosition();
  const tx = useTransaction();
  const [text, setText] = useState("");

  const shares = parseUnits(text, vault.shareDecimals);
  const debounced = useDebounced(shares);
  const preview = useQuery({
    queryKey: ["vault", client.address, "preview-withdrawal", debounced?.toString()],
    queryFn: () => client.previewWithdrawal(debounced!),
    enabled: debounced !== null && debounced > 0n && vault.record.checkpoints > 0n,
  });

  const owned = position.data?.shares ?? 0n;
  const problem =
    text === ""
      ? null
      : shares === null
        ? "Enter a valid amount."
        : shares === 0n
          ? "Enter an amount above zero."
          : shares > owned
            ? `You have ${formatUnits(owned, vault.shareDecimals)} ${vault.symbol}.`
            : null;
  const canSubmit = ready && !problem && shares !== null && shares > 0n && !tx.busy;
  const escape = vault.flags.escapeMode;

  async function submit() {
    if (!canSubmit || !address || shares === null) return;
    const call = escape
      ? client.redeemInKindCall(shares, address)
      : client.requestWithdrawalCall(shares, address);
    if (await tx.send([call])) setText("");
  }

  const pending = (position.data?.withdrawals ?? []).filter((w) => w.status === "pending");

  return (
    <div className="space-y-4">
      {escape && (
        <Notice tone="warning">
          The vault is in escape mode. Redeeming burns your shares for your slice of every token the vault
          holds publicly, paid straight to you.
        </Notice>
      )}
      <AmountInput
        id="withdraw-shares"
        label={escape ? `Redeem ${vault.symbol} in kind` : `Withdraw ${vault.symbol}`}
        unit={vault.symbol}
        value={text}
        onChange={setText}
        onMax={address ? () => setText(toInputValue(owned, vault.shareDecimals)) : undefined}
        disabled={tx.busy}
      />
      <p className="text-ink-2 text-[13px]">
        {problem ??
          (preview.data !== undefined && shares && !escape
            ? `Worth about ${formatUnits(preview.data, vault.asset.decimals)} ${vault.asset.symbol} at the latest proven NAV, after the exit fee. If it isn't paid within ${formatDuration(vault.guards.escapeDelay)}, you can open the escape hatch.`
            : `Your shares: ${address ? formatUnits(owned, vault.shareDecimals) : "—"} ${vault.symbol}`)}
      </p>
      <Button className="w-full" onClick={submit} disabled={!canSubmit}>
        {!address ? "Connect a wallet to withdraw" : escape ? "Redeem in kind" : "Request withdrawal"}
      </Button>
      <TransactionStatus
        state={tx.state}
        successText={
          escape
            ? "Redeemed."
            : `Withdrawal requested. If it isn't paid within ${formatDuration(vault.guards.escapeDelay)}, you can open the escape hatch.`
        }
      />
      {pending.length > 0 && <PendingWithdrawals vault={vault} requests={pending} />}
    </div>
  );
}

function PendingWithdrawals({ vault, requests }: { vault: VaultSummary; requests: WithdrawalRequest[] }) {
  const client = useVaultClient();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  return (
    <div className="border-line space-y-2 border-t pt-4">
      <h3 className="text-ink text-[13px] font-medium">Your waiting requests</h3>
      <ul className="space-y-2">
        {requests.map((w) => {
          const waited = now() - w.requestedAt;
          const overdue = waited > vault.guards.escapeDelay;
          return (
            <li
              key={w.id.toString()}
              className="bg-paper animate-pop-in flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-[13px]"
            >
              <span className="font-mono tabular-nums">
                #{w.id.toString()} · {formatUnits(w.shares, vault.shareDecimals)} {vault.symbol} · waiting{" "}
                {formatDuration(waited > 0n ? waited : 0n)}
              </span>
              <span className="flex gap-2">
                {overdue && !vault.flags.escapeMode && (
                  <Button
                    variant="secondary"
                    disabled={!ready || tx.busy}
                    onClick={() => tx.send([client.triggerEscapeCall(w.id)])}
                  >
                    Open escape hatch
                  </Button>
                )}
                {!vault.flags.escapeMode && (
                  <PayOut vault={vault} request={w} disabled={!ready || tx.busy} send={(c) => tx.send([c])} />
                )}
                <Button
                  variant="secondary"
                  disabled={!ready || tx.busy}
                  onClick={() => tx.send([client.cancelWithdrawalCall(w.id)])}
                >
                  Cancel
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-muted text-xs">
        You can pay out your own request once a NAV posted after it is on chain and the vault has the
        money unshielded. If a request waits more than {formatDuration(vault.guards.escapeDelay)}, anyone can open the escape
        hatch and every holder can take their slice of the vault directly.
      </p>
      <TransactionStatus state={tx.state} successText="Done." />
    </div>
  );
}

/** Self-serve payout: the depositor pays their own request, priced by the vault's NAV. */
function PayOut({
  vault,
  request,
  disabled,
  send,
}: {
  vault: VaultSummary;
  request: WithdrawalRequest;
  disabled: boolean;
  send: (call: Call) => unknown;
}) {
  const client = useVaultClient();
  const check = useQuery({
    queryKey: ["vault", vault.address, "payout", request.id.toString()],
    queryFn: () => client.payoutCheck(request, vault.asset.address, vault.guards.payoutToleranceBps),
    refetchInterval: 15_000,
  });
  if (!check.data) return null;
  if (check.data.blocker) return <span className="text-muted self-center text-xs">{check.data.blocker}</span>;
  return (
    <Button
      disabled={disabled}
      onClick={() => send(client.fulfillCall(request.id, vault.asset.address, check.data!.pay))}
    >
      Pay out {formatUnits(check.data.pay, vault.asset.decimals)} {vault.asset.symbol}
    </Button>
  );
}
