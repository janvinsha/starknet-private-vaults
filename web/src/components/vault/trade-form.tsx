"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useReadyToTransact } from "@/components/network-guard";
import { useVaultClient } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { AmountInput, Button, fieldLabel, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useDebounced } from "@/hooks/use-debounced";
import { useTransaction } from "@/hooks/use-transaction";
import { formatBps, formatUnits, parseUnits, shortAddress, toInputValue } from "@/lib/format";
import type { VaultOverview } from "@/lib/vault-client";
import { withSlippage } from "@/lib/vault-math";

const TOLERANCE_PRESETS_BPS = [10, 50, 100];

export function TradeForm({ vault }: { vault: VaultOverview }) {
  const client = useVaultClient();
  const { address } = useWallet();
  const ready = useReadyToTransact();
  const tx = useTransaction();

  const tokens = vault.holdings;
  const [tokenInAddress, setTokenIn] = useState(vault.asset.address);
  const [tokenOutAddress, setTokenOut] = useState(
    () => tokens.find((t) => t.address !== vault.asset.address)?.address ?? vault.asset.address,
  );
  const [text, setText] = useState("");
  const tolerances = [...new Set([...TOLERANCE_PRESETS_BPS, vault.maxSlippageBps])]
    .filter((bps) => bps <= vault.maxSlippageBps)
    .sort((a, b) => a - b);
  const [toleranceBps, setTolerance] = useState(tolerances[0] ?? vault.maxSlippageBps);

  const tokenIn = tokens.find((t) => t.address === tokenInAddress);
  const tokenOut = tokens.find((t) => t.address === tokenOutAddress);
  const amount = tokenIn ? parseUnits(text, tokenIn.decimals) : null;
  const debounced = useDebounced(amount);

  const quote = useQuery({
    queryKey: ["vault", client.address, "quote", tokenInAddress, tokenOutAddress, debounced?.toString()],
    queryFn: () => client.quote(vault.priceOracle, tokenInAddress, debounced!, tokenOutAddress),
    enabled: debounced !== null && debounced > 0n && tokenInAddress !== tokenOutAddress,
  });

  const isLeader = address !== null && address === vault.leader;
  const problem =
    tokenInAddress === tokenOutAddress
      ? "Pick two different tokens."
      : text === "" || !tokenIn
        ? null
        : amount === null
          ? "Enter a valid amount."
          : amount === 0n
            ? "Enter an amount above zero."
            : amount > tokenIn.balance
              ? `The vault holds ${formatUnits(tokenIn.balance, tokenIn.decimals)} ${tokenIn.symbol}.`
              : null;
  const expected = quote.data;
  const minOut = expected === undefined ? undefined : withSlippage(expected, toleranceBps);
  const canSubmit =
    ready &&
    isLeader &&
    !vault.paused &&
    !problem &&
    amount !== null &&
    amount > 0n &&
    debounced === amount &&
    minOut !== undefined &&
    !tx.busy;

  async function submit() {
    if (!canSubmit || amount === null || minOut === undefined) return;
    if (await tx.send([client.swapCall(tokenInAddress, tokenOutAddress, amount, minOut)])) setText("");
  }

  return (
    <div className="space-y-4">
      {address && !isLeader && (
        <Notice tone="warning">
          Only the vault&apos;s leader ({shortAddress(vault.leader)}) can trade. You can still preview trades
          here.
        </Notice>
      )}
      <div className="grid grid-cols-2 gap-3">
        <TokenSelect id="token-in" label="Sell" value={tokenInAddress} onChange={setTokenIn} vault={vault} />
        <TokenSelect
          id="token-out"
          label="Buy"
          value={tokenOutAddress}
          onChange={setTokenOut}
          vault={vault}
        />
      </div>
      <AmountInput
        id="trade-amount"
        label={`Amount of ${tokenIn?.symbol ?? ""} to sell`}
        unit={tokenIn?.symbol ?? ""}
        value={text}
        onChange={setText}
        onMax={tokenIn ? () => setText(toInputValue(tokenIn.balance, tokenIn.decimals)) : undefined}
        disabled={tx.busy}
      />
      <fieldset>
        <legend className={fieldLabel}>Slippage tolerance</legend>
        <div className="flex">
          {tolerances.map((bps) => (
            <button
              key={bps}
              type="button"
              onClick={() => setTolerance(bps)}
              aria-pressed={bps === toleranceBps}
              className={`-ml-px h-10 border px-3 font-mono text-xs first:ml-0 first:rounded-l-[3px] last:rounded-r-[3px] sm:h-8 ${
                bps === toleranceBps
                  ? "border-accent bg-accent-wash text-accent-ink relative"
                  : "border-line-strong bg-surface text-ink-2 hover:text-ink"
              }`}
            >
              {formatBps(bps)}
            </button>
          ))}
        </div>
      </fieldset>
      <p className="text-ink-2 text-[13px]">
        {problem ??
          (expected !== undefined && minOut !== undefined && tokenOut
            ? `Oracle price gives ${formatUnits(expected, tokenOut.decimals)} ${tokenOut.symbol}. The trade reverts below ${formatUnits(minOut, tokenOut.decimals)} ${tokenOut.symbol}.`
            : `The vault never accepts more than ${formatBps(vault.maxSlippageBps)} below the oracle price.`)}
      </p>
      <Button className="w-full" onClick={submit} disabled={!canSubmit}>
        {!address ? "Connect the leader wallet" : vault.paused ? "Trading is paused" : "Execute trade"}
      </Button>
      <TransactionStatus state={tx.state} successText="Trade executed." />
    </div>
  );
}

function TokenSelect({
  id,
  label,
  value,
  onChange,
  vault,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  vault: VaultOverview;
}) {
  return (
    <div>
      <label htmlFor={id} className={fieldLabel}>
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="border-line-strong bg-surface text-ink focus:border-accent focus:ring-accent h-10 w-full rounded-[3px] border px-2.5 font-mono text-[13px] outline-none focus:ring-1"
      >
        {vault.holdings.map((token) => (
          <option key={token.address} value={token.address}>
            {token.symbol} ({formatUnits(token.balance, token.decimals)})
          </option>
        ))}
      </select>
    </div>
  );
}
