"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useReadyToTransact } from "@/components/network-guard";
import { TransactionStatus } from "@/components/transaction-status";
import { Amount, AmountInput, Button, Card, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { usePrivateVaultClient, type PrivateOverview } from "@/hooks/use-private-vault";
import { useTransaction } from "@/hooks/use-transaction";
import { DEPLOYMENT } from "@/lib/deployment";
import { formatUnits, parseUnits, shortAddress, toInputValue } from "@/lib/format";
import type { NumberedWithdrawal } from "@/lib/private-vault-client";
import { privateDeposit, supportsStrk20 } from "@/lib/strk20";
import { useDebounced } from "@/hooks/use-debounced";

import { timeAgo } from "./overview";

type Position = {
  assetBalance: bigint;
  shares: bigint;
  value: bigint;
  withdrawals: NumberedWithdrawal[];
};

const FAUCET_UNITS = 1_000n;
/** Minimum shares on a deposit: the preview less 0.5%, in case a checkpoint lands first. */
const DEPOSIT_TOLERANCE_BPS = 50n;

export function PositionCard({
  vault,
  position,
}: {
  vault: PrivateOverview;
  position: Position | undefined;
}) {
  const { address } = useWallet();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  const { asset } = vault;

  if (!address) {
    return (
      <Card title="Your position">
        <p className="text-ink-2 text-sm">Connect a wallet to deposit, see your shares and withdraw.</p>
      </Card>
    );
  }

  return (
    <Card title="Your position">
      <dl className="grid grid-cols-3 gap-3 text-sm">
        <div>
          <dt className="text-muted text-xs">Wallet</dt>
          <dd className="mt-1">
            <Amount
              value={position ? formatUnits(position.assetBalance, asset.decimals) : "…"}
              unit={asset.symbol}
            />
          </dd>
        </div>
        <div>
          <dt className="text-muted text-xs">Shares</dt>
          <dd className="mt-1">
            <Amount value={position ? formatUnits(position.shares, vault.shareDecimals) : "…"} />
          </dd>
        </div>
        <div>
          <dt className="text-muted text-xs">Worth now</dt>
          <dd className="mt-1">
            <Amount
              value={position ? formatUnits(position.value, asset.decimals) : "…"}
              unit={asset.symbol}
            />
          </dd>
        </div>
      </dl>
      {DEPLOYMENT.mocks && (
        <div className="border-line mt-4 space-y-2 border-t pt-4">
          <Button
            variant="secondary"
            className="w-full"
            disabled={!ready || tx.busy}
            onClick={() =>
              tx.send([
                {
                  contractAddress: asset.address,
                  entrypoint: "mint",
                  calldata: [
                    address,
                    `0x${(FAUCET_UNITS * 10n ** BigInt(asset.decimals)).toString(16)}`,
                    "0x0",
                  ],
                },
              ])
            }
          >
            Get {FAUCET_UNITS.toLocaleString("en-US")} test {asset.symbol}
          </Button>
          <TransactionStatus state={tx.state} successText={`Test ${asset.symbol} sent to your wallet.`} />
        </div>
      )}
    </Card>
  );
}

export function DepositCard({ vault, position }: { vault: PrivateOverview; position: Position | undefined }) {
  const client = usePrivateVaultClient();
  const { address, walletAccount } = useWallet();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  const [text, setText] = useState("");
  const [privately, setPrivately] = useState(false);
  const [privateNote, setPrivateNote] = useState<string | null>(null);
  const { asset } = vault;
  const amount = parseUnits(text, asset.decimals);
  const debounced = useDebounced(amount, 300);
  const canPrivate = supportsStrk20(walletAccount);

  const preview = useQuery({
    queryKey: ["vault", "private", "preview-deposit", debounced?.toString()],
    enabled: Boolean(debounced && vault.latest),
    queryFn: () => client.previewDeposit(debounced!),
  });

  const blocked = vault.flags.escapeMode
    ? "The escape hatch is open, so deposits are off."
    : !vault.flags.navFresh
      ? "The last NAV proof is too old. Deposits open again after the next checkpoint."
      : null;
  const tooMuch = amount !== null && position !== undefined && amount > position.assetBalance;

  async function submit() {
    if (!amount || !address) return;
    const minShares = preview.data ? (preview.data * (10_000n - DEPOSIT_TOLERANCE_BPS)) / 10_000n : 0n;
    if (privately && supportsStrk20(walletAccount)) {
      setPrivateNote(null);
      try {
        const result = await privateDeposit(walletAccount, asset.address, amount, (receiver) =>
          client.depositCalls(asset.address, amount, receiver, minShares),
        );
        setPrivateNote(`Deposited from your private account ${shortAddress(result.shadow)}.`);
        setText("");
      } catch (cause) {
        setPrivateNote(cause instanceof Error ? cause.message : "Private deposit failed.");
      }
      return;
    }
    if (await tx.send(client.depositCalls(asset.address, amount, address, minShares))) setText("");
  }

  return (
    <Card title="Deposit">
      {blocked && (
        <div className="mb-3">
          <Notice tone="warning">{blocked}</Notice>
        </div>
      )}
      <AmountInput
        id="deposit-amount"
        label="Amount"
        value={text}
        onChange={setText}
        unit={asset.symbol}
        onMax={position ? () => setText(toInputValue(position.assetBalance, asset.decimals)) : undefined}
      />
      <p className="text-muted mt-2 text-xs">
        {amount && preview.data !== undefined
          ? `You get about ${formatUnits(preview.data, vault.shareDecimals)} shares at the last proven value.`
          : "Shares are priced at the last proven vault value."}
      </p>
      {tooMuch && <p className="mt-1 text-xs text-red-700">That is more than your wallet holds.</p>}
      {canPrivate && (
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={privately} onChange={(e) => setPrivately(e.target.checked)} />
          Deposit from my private STRK20 balance
        </label>
      )}
      <Button
        className="mt-4 w-full"
        disabled={!ready || tx.busy || !amount || tooMuch || blocked !== null}
        onClick={submit}
      >
        Approve and deposit
      </Button>
      <div className="mt-3">
        <TransactionStatus
          state={tx.state}
          successText="Deposit confirmed. Your shares are in your wallet."
        />
        {privateNote && <Notice>{privateNote}</Notice>}
      </div>
    </Card>
  );
}

export function WithdrawCard({
  vault,
  position,
}: {
  vault: PrivateOverview;
  position: Position | undefined;
}) {
  const client = usePrivateVaultClient();
  const { address } = useWallet();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  const [text, setText] = useState("");
  const shares = parseUnits(text, vault.shareDecimals);
  const debounced = useDebounced(shares, 300);
  const preview = useQuery({
    queryKey: ["vault", "private", "preview-withdrawal", debounced?.toString()],
    enabled: Boolean(debounced && vault.latest),
    queryFn: () => client.previewWithdrawal(debounced!),
  });
  const tooMuch = shares !== null && position !== undefined && shares > position.shares;

  return (
    <Card title="Withdraw">
      <p className="text-ink-2 mb-3 text-xs">
        Ask to withdraw and your shares go into escrow. The guardian pays you at the next proven value. If
        nobody pays within {Number(vault.guards.escapeDelay) / 86_400} days, anyone can open the escape hatch
        and holders take their share of the vault directly.
      </p>
      <AmountInput
        id="withdraw-shares"
        label="Shares"
        value={text}
        onChange={setText}
        unit="shares"
        onMax={position ? () => setText(toInputValue(position.shares, vault.shareDecimals)) : undefined}
      />
      <p className="text-muted mt-2 text-xs">
        {shares && preview.data !== undefined
          ? `Worth about ${formatUnits(preview.data, vault.asset.decimals)} ${vault.asset.symbol} at the last proven value.`
          : "You are paid at the next proven value, not this one."}
      </p>
      {tooMuch && <p className="mt-1 text-xs text-red-700">You do not hold that many shares.</p>}
      <Button
        variant="secondary"
        className="mt-4 w-full"
        disabled={!ready || tx.busy || !shares || tooMuch || vault.flags.escapeMode}
        onClick={async () => {
          if (shares && address && (await tx.send([client.requestWithdrawalCall(shares, address)])))
            setText("");
        }}
      >
        Request withdrawal
      </Button>
      <div className="mt-3">
        <TransactionStatus
          state={tx.state}
          successText="Request recorded. It is paid at the next checkpoint."
        />
      </div>
    </Card>
  );
}

const STATUS_TEXT: Record<NumberedWithdrawal["status"], string> = {
  none: "Unknown",
  pending: "Waiting for the next proof",
  fulfilled: "Paid",
  cancelled: "Cancelled",
};

export function WithdrawalsCard({
  vault,
  position,
}: {
  vault: PrivateOverview;
  position: Position | undefined;
}) {
  const client = usePrivateVaultClient();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  const requests = position?.withdrawals ?? [];
  if (requests.length === 0) return null;

  return (
    <Card title="Your withdrawal requests" flush>
      <ul className="text-sm">
        {requests.map((request) => (
          <li
            key={request.id.toString()}
            className="border-line flex items-center justify-between gap-3 border-b px-4 py-2.5"
          >
            <div>
              <div>
                <Amount value={formatUnits(request.shares, vault.shareDecimals)} unit="shares" />
                <span className="text-muted ml-2 text-xs">#{request.id.toString()}</span>
              </div>
              <div className="text-muted text-xs">
                Asked {timeAgo(Number(request.requestedAt))}
                {request.status === "fulfilled" && ` · paid to ${shortAddress(request.receiver)}`}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`rounded-[3px] px-1.5 py-0.5 text-[11px] ${
                  request.status === "fulfilled"
                    ? "bg-accent-wash text-accent-ink"
                    : request.status === "pending"
                      ? "bg-amber-50 text-amber-900"
                      : "bg-paper text-ink-2"
                }`}
              >
                {STATUS_TEXT[request.status]}
              </span>
              {request.status === "pending" && (
                <button
                  type="button"
                  className="text-ink-2 hover:text-ink text-xs underline disabled:opacity-50"
                  disabled={!ready || tx.busy}
                  onClick={() => tx.send([client.cancelWithdrawalCall(request.id)])}
                >
                  Cancel
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className="px-4 py-2">
        <TransactionStatus
          state={tx.state}
          successText="Request cancelled. The shares are back in your wallet."
        />
      </div>
    </Card>
  );
}
