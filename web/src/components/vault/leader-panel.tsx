"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useReadyToTransact } from "@/components/network-guard";
import { useApp, useVaultClient } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { AmountInput, Button, Card, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useDebounced } from "@/hooks/use-debounced";
import { useFactoryTerms } from "@/hooks/use-explorer";
import { useTransaction } from "@/hooks/use-transaction";
import { usePosition, useWithdrawalQueue } from "@/hooks/use-vault";
import { formatBps, formatUnits, parseUnits, shortAddress, toInputValue } from "@/lib/format";
import { leaderStakeBps } from "@/lib/metrics";
import type { VaultSummary } from "@/lib/vault";
import { formatDuration, withSlippage } from "@/lib/vault-math";
import {
  guardianPost,
  navMessage,
  randomFelt,
  registerActionsHash,
  registerPoolCall,
  signApproval,
  type GuardianNavResult,
} from "@/lib/guardian";

const STAKE_TOLERANCE_BPS = 50;
const now = () => BigInt(Math.floor(Date.now() / 1000));

/** What the leader does from the browser: lock a stake and watch the withdrawal queue. */
export function LeaderPanel({ vault }: { vault: VaultSummary }) {
  return (
    <Card title="Lead this vault">
      <div className="space-y-6">
        <StakeForm vault={vault} />
        <NavForm vault={vault} />
        <Queue vault={vault} />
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
      <h3 className="text-ink text-[13px] font-medium">Your locked stake</h3>
      <p className="text-ink-2 text-[13px]">
        {formatUnits(vault.leaderLockedShares, vault.shareDecimals)} {vault.symbol} locked, {formatBps(stake)}{" "}
        of all shares. The vault&apos;s terms ask for {formatBps(vault.guards.minLeaderStakeBps)}
        {short ? ", so add more to meet them." : "."}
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

function NavForm({ vault }: { vault: VaultSummary }) {
  const { config, factory, provider } = useApp();
  const { account, address } = useWallet();
  const terms = useFactoryTerms();
  const [poolKey, setPoolKey] = useState<bigint | null>(null);
  const [keyName, setKeyName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GuardianNavResult | null>(null);

  if (!terms.data?.demoNav) return null;
  if (!config.guardianUrl) {
    return (
      <Notice tone="warning">
        The demo guardian URL is not configured. Set NEXT_PUBLIC_GUARDIAN_URL to enable NAV posting.
      </Notice>
    );
  }
  const guardianUrl = config.guardianUrl;

  async function readKey(file: File) {
    setError(null);
    try {
      const parsed = JSON.parse(await file.text()) as { pool_key?: string };
      if (!parsed.pool_key) throw new Error("This file has no pool_key field.");
      setPoolKey(BigInt(parsed.pool_key));
      setKeyName(file.name);
    } catch (cause) {
      setPoolKey(null);
      setKeyName("");
      setError(cause instanceof Error ? cause.message : "Could not read the pool key.");
    }
  }

  async function register() {
    if (!account || !address || !poolKey || !factory) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const infra = await factory.infrastructure();
      const random = randomFelt();
      const salt = randomFelt();
      const expires = BigInt(Math.floor(Date.now() / 1000) + 300);
      const actions = registerActionsHash(BigInt(vault.address), random, salt);
      const leaderSignature = await signApproval(
        account,
        config.chainId,
        BigInt(vault.address),
        actions,
        expires,
      );
      const approved = await guardianPost<{
        signature: string[];
        signatureValues?: string[];
      }>(guardianUrl, "/v1/approve", {
        vault: BigInt(vault.address),
        expires,
        leaderSignature,
        proposal: { kind: "register", random, salt },
      });
      const signature = approved.signature.map((value) => BigInt(value));
      const call = registerPoolCall(
        BigInt(infra.pool),
        BigInt(vault.address),
        poolKey,
        random,
        salt,
        signature,
      );
      const { transaction_hash } = await account.execute([call]);
      const receipt = await provider.waitForTransaction(transaction_hash);
      if (!receipt.isSuccess()) throw new Error("Pool registration transaction failed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not register the pool key.");
    } finally {
      setBusy(false);
    }
  }

  async function postNav() {
    if (!account || !address || !poolKey) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const target = await guardianPost<{ epoch: string; needsSnapshot: boolean }>(
        guardianUrl,
        `/v1/nav-target/${vault.address}`,
      );
      const epoch = BigInt(target.epoch);
      const expires = BigInt(Math.floor(Date.now() / 1000) + 300);
      const leaderSignature = await signApproval(
        account,
        config.chainId,
        BigInt(vault.address),
        navMessage(BigInt(vault.address), epoch),
        expires,
      );
      const posted = await guardianPost<{
        epoch: string;
        nav: string;
        holdingsCommitment: string;
        transactions: Record<string, string>;
      }>(guardianUrl, "/v1/nav", {
        vault: BigInt(vault.address),
        epoch,
        expires,
        leaderSignature,
        poolKey,
        notes: [],
        holdingsSalt: randomFelt(),
      });
      setResult({
        epoch: BigInt(posted.epoch),
        nav: BigInt(posted.nav),
        holdingsCommitment: BigInt(posted.holdingsCommitment),
        transactions: posted.transactions,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not post NAV.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 border-t border-ink/10 pt-5">
      <h3 className="text-ink text-[13px] font-medium">Demo NAV</h3>
      <p className="text-ink-2 text-[13px]">
        Upload the pool-key file downloaded when this vault was created. Demo mode exposes this key to the
        test pool and guardian; never reuse it for another vault.
      </p>
      <input
        type="file"
        accept="application/json,.json"
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void readKey(file);
        }}
      />
      {keyName && <p className="text-muted text-xs">Loaded {keyName}</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void register()} disabled={!poolKey || !account || busy}>
          Register pool key
        </Button>
        <Button onClick={() => void postNav()} disabled={!poolKey || !account || busy}>
          Post NAV
        </Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {result && (
        <Notice tone="success">
          Epoch {result.epoch.toString()} posted with demo NAV {result.nav.toString()} base-asset units.
        </Notice>
      )}
    </section>
  );
}

function Queue({ vault }: { vault: VaultSummary }) {
  const queue = useWithdrawalQueue();
  const requests = queue.data ?? [];
  return (
    <section className="space-y-2">
      <h3 className="text-ink text-[13px] font-medium">Withdrawals waiting</h3>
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
        Past {formatDuration(vault.guards.escapeDelay)}, the holder can open the escape hatch and redeem in
        kind.
      </p>
    </section>
  );
}
