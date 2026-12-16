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

export function RedeemForm({ vault }: { vault: VaultOverview }) {
  const client = useVaultClient();
  const { address } = useWallet();
  const ready = useReadyToTransact();
  const position = usePosition();
  const tx = useTransaction();
  const [text, setText] = useState("");

  const shares = parseUnits(text, vault.shareDecimals);
  const debounced = useDebounced(shares);
  const preview = useQuery({
    queryKey: ["vault", client.address, "preview-redeem", debounced?.toString()],
    queryFn: () => client.previewRedeem(debounced!),
    enabled: debounced !== null && debounced > 0n,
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
            ? `You hold ${formatUnits(owned, vault.shareDecimals)} ${vault.symbol}.`
            : null;
  const canSubmit = ready && !problem && shares !== null && shares > 0n && !tx.busy;
  const symbols = new Map(vault.holdings.map((h) => [h.address, h]));
  const payout = (preview.data ?? []).filter((item) => item.amount > 0n);

  async function submit() {
    if (!canSubmit || !address || shares === null) return;
    if (await tx.send([client.redeemCall(shares, address)])) setText("");
  }

  return (
    <div className="space-y-4">
      <AmountInput
        id="redeem-shares"
        label={`Withdraw ${vault.symbol}`}
        unit={vault.symbol}
        value={text}
        onChange={setText}
        onMax={address ? () => setText(toInputValue(owned, vault.shareDecimals)) : undefined}
        disabled={tx.busy}
      />
      {problem ? (
        <p className="text-ink-2 text-[13px]">{problem}</p>
      ) : payout.length > 0 && shares ? (
        <div className="text-ink-2 text-[13px]">
          <p>You receive your share of each holding, after the exit fee:</p>
          <ul className="text-ink mt-1 font-mono tabular-nums">
            {payout.map((item) => {
              const token = symbols.get(item.token);
              return (
                <li key={item.token}>
                  {token
                    ? `${formatUnits(item.amount, token.decimals)} ${token.symbol}`
                    : item.amount.toString()}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="text-ink-2 text-[13px]">Withdrawals stay open even while the vault is paused.</p>
      )}
      <Button className="w-full" onClick={submit} disabled={!canSubmit}>
        {address ? "Withdraw" : "Connect a wallet to withdraw"}
      </Button>
      <TransactionStatus state={tx.state} successText="Withdrawal confirmed." />
    </div>
  );
}
