"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useReadyToTransact } from "@/components/network-guard";
import { useVaultClient } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { AmountInput, Button, Card, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useDebounced } from "@/hooks/use-debounced";
import { useTransaction } from "@/hooks/use-transaction";
import { useCheckpoints, usePosition, useWithdrawalQueue } from "@/hooks/use-vault";
import { formatBps, formatUnits, parseUnits, shortAddress, toInputValue } from "@/lib/format";
import { leaderStakeBps } from "@/lib/metrics";
import type { VaultSummary } from "@/lib/vault";
import { formatDuration, withSlippage } from "@/lib/vault-math";

const STAKE_TOLERANCE_BPS = 50;
const now = () => BigInt(Math.floor(Date.now() / 1000));

/** What the leader does from the browser: lock a stake, open NAV epochs and watch the queue. */
export function LeaderPanel({ vault }: { vault: VaultSummary }) {
  return (
    <Card title="Lead this vault">
      <div className="space-y-6">
        <StakeForm vault={vault} />
        <EpochControl vault={vault} />
        <Queue vault={vault} />
        <Notice>
          Trades run in the STRK20 pool through a fresh shadow account each time, so they need your pool key,
          the guardian&apos;s co-signature and a STARK proof. That runs from the guardian service and its
          command line, not from a browser wallet.
        </Notice>
      </div>
    </Card>
  );
}

function StakeForm({ vault }: { vault: VaultSummary }) {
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
      : amount === null || amount === 0n
        ? "Enter an amount above zero."
        : amount > balance
          ? `You have ${formatUnits(balance, asset.decimals)} ${asset.symbol}.`
          : null;
  const canSubmit =
    ready &&
    !problem &&
    amount !== null &&
    amount > 0n &&
    preview.data !== undefined &&
    debounced === amount &&
    !tx.busy &&
    !vault.flags.escapeMode;
  const stake = leaderStakeBps(vault);
  const short = stake < vault.guards.minLeaderStakeBps;

  async function submit() {
    if (!canSubmit || amount === null || preview.data === undefined) return;
    if (
      await tx.send(
        client.leaderStakeCalls(asset.address, amount, withSlippage(preview.data, STAKE_TOLERANCE_BPS)),
      )
    )
      setText("");
  }

  return (
    <section className="space-y-3">
      <h3 className="text-ink text-[13px] font-semibold">Your locked stake</h3>
      <p className="text-ink-2 text-[13px]">
        {formatUnits(vault.leaderLockedShares, vault.shareDecimals)} {vault.symbol} locked, {formatBps(stake)}{" "}
        of all shares. The vault needs {formatBps(vault.guards.minLeaderStakeBps)} before it allows trades
        {short ? ", so trading is off until you add more." : "."}
      </p>
      <AmountInput
        id="leader-stake"
        label={`Add stake in ${asset.symbol}`}
        unit={asset.symbol}
        value={text}
        onChange={setText}
        onMax={address ? () => setText(toInputValue(balance, asset.decimals)) : undefined}
        disabled={tx.busy}
      />
      {problem && <p className="text-ink-2 text-[13px]">{problem}</p>}
      <Button className="w-full" onClick={submit} disabled={!canSubmit}>
        Lock stake
      </Button>
      <TransactionStatus state={tx.state} successText="Stake locked. Followers see it on the vault page." />
    </section>
  );
}

function EpochControl({ vault }: { vault: VaultSummary }) {
  const client = useVaultClient();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  const checkpoints = useCheckpoints();
  const { snapshot, guards } = vault;
  const first = snapshot.epoch === 0n;
  const provenUpTo = checkpoints.data?.at(-1)?.epoch ?? 0n;
  const waitingForProof = !first && provenUpTo < snapshot.epoch;
  const earliest = first
    ? 0n
    : snapshot.timestamp + (waitingForProof ? guards.maxNavAge : guards.minEpochInterval);
  const wait = earliest > now() ? earliest - now() : 0n;
  const status = first
    ? "No NAV epoch is open yet. Open the first one, then the guardian proves its NAV."
    : waitingForProof
      ? `Epoch ${snapshot.epoch} is open and waiting for its NAV proof.`
      : `Epoch ${snapshot.epoch} is proven.`;

  return (
    <section className="space-y-3">
      <h3 className="text-ink text-[13px] font-semibold">NAV epochs</h3>
      <p className="text-ink-2 text-[13px]">
        {status}{" "}
        {wait > 0n
          ? `The next epoch can open in ${formatDuration(wait)}.`
          : "Anyone can open the next epoch now."}
      </p>
      <Button
        variant="secondary"
        className="w-full"
        disabled={!ready || tx.busy || wait > 0n || vault.flags.escapeMode}
        onClick={() => tx.send([client.snapshotCall()])}
      >
        Open the next NAV epoch
      </Button>
      <TransactionStatus
        state={tx.state}
        successText="Epoch opened. The guardian service proves its NAV next."
      />
    </section>
  );
}

function Queue({ vault }: { vault: VaultSummary }) {
  const queue = useWithdrawalQueue();
  const requests = queue.data ?? [];
  return (
    <section className="space-y-2">
      <h3 className="text-ink text-[13px] font-semibold">Withdrawals waiting</h3>
      {queue.isPending ? (
        <p className="text-muted font-mono text-xs">Reading the queue…</p>
      ) : requests.length === 0 ? (
        <p className="text-ink-2 text-[13px]">No one is waiting.</p>
      ) : (
        <ul className="space-y-1 text-[13px]">
          {requests.map((w) => {
            const waited = now() - w.requestedAt;
            const late = waited > vault.guards.escapeDelay;
            return (
              <li key={w.id.toString()} className="font-mono tabular-nums">
                #{w.id.toString()} · {formatUnits(w.shares, vault.shareDecimals)} {vault.symbol} to{" "}
                {shortAddress(w.receiver)} ·{" "}
                <span className={late ? "text-red-700" : ""}>
                  waiting {formatDuration(waited > 0n ? waited : 0n)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-muted text-xs">
        The guardian service pays these at the next proven NAV. Past{" "}
        {formatDuration(vault.guards.escapeDelay)}, any holder can open the escape hatch.
      </p>
    </section>
  );
}
