"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useReadyToTransact } from "@/components/network-guard";
import { useApp, useVaultClient } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { AmountInput, Button, Card, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useDebounced } from "@/hooks/use-debounced";
import { useFactoryTerms } from "@/hooks/use-explorer";
import { useTransaction } from "@/hooks/use-transaction";
import { useCheckpoints, usePosition, useWithdrawalQueue, vaultKeys } from "@/hooks/use-vault";
import { describeError } from "@/lib/errors";
import { formatBps, formatUnits, parseUnits, shortAddress, toInputValue } from "@/lib/format";
import { leaderStakeBps } from "@/lib/metrics";
import type { VaultSummary } from "@/lib/vault";
import { formatDuration, nextNavSnapshotAt, withSlippage } from "@/lib/vault-math";
import {
  autoNavMessage,
  disclosureMessage,
  downloadDisclosure,
  guardianPost,
  navMessage,
  randomFelt,
  registerActionsHash,
  registerPoolCall,
  poolPublicKey,
  signApproval,
  type GuardianNavResult,
  type HoldingsDisclosure,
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
      <div className="max-w-sm">
        <AmountInput
          id="leader-stake"
          label={`Add stake in ${asset.symbol}`}
          unit={asset.symbol}
          value={text}
          onChange={setText}
          onMax={address ? () => setText(toInputValue(balance, asset.decimals)) : undefined}
          disabled={tx.busy}
        />
      </div>
      {problem && <p className="text-ink-2 text-[13px]">{problem}</p>}
      <Button onClick={submit} disabled={!canSubmit}>
        Lock stake
      </Button>
      <TransactionStatus state={tx.state} successText="Stake locked. Followers see it on the vault page." />
    </section>
  );
}

function NavForm({ vault }: { vault: VaultSummary }) {
  const { config, factory, provider } = useApp();
  const queryClient = useQueryClient();
  const { account, address } = useWallet();
  const terms = useFactoryTerms();
  const checkpoints = useCheckpoints();
  const [poolKey, setPoolKey] = useState<bigint | null>(null);
  const [keyName, setKeyName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GuardianNavResult | null>(null);
  const [registrationStatus, setRegistrationStatus] = useState<
    "unknown" | "checking" | "registered" | "not-registered" | "different-key" | "error"
  >("unknown");
  const [operation, setOperation] = useState<"register" | "nav" | null>(null);
  const currentBlock = useQuery({
    queryKey: ["vault", vault.address, "nav-current-block", config.chainId],
    queryFn: async () => BigInt((await provider.getBlock("latest")).timestamp),
    refetchInterval: 15_000,
    enabled: vault.snapshot.epoch > 0n && Boolean(terms.data?.demoNav && config.guardianUrl),
  });
  const latestCheckpoint = checkpoints.data?.at(-1);
  const previousSnapshotProven = latestCheckpoint?.epoch === vault.snapshot.epoch;
  const nextSnapshotAt =
    vault.snapshot.epoch === 0n
      ? null
      : nextNavSnapshotAt(
          vault.snapshot.timestamp,
          vault.guards.minEpochInterval,
          vault.guards.maxNavAge,
          previousSnapshotProven,
        );
  const navTimingReady =
    nextSnapshotAt === null ||
    (checkpoints.isSuccess && currentBlock.data !== undefined && currentBlock.data >= nextSnapshotAt);
  const timingError = checkpoints.error ?? currentBlock.error;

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
    setResult(null);
    try {
      const parsed = JSON.parse(await file.text()) as { pool_key?: string };
      if (!parsed.pool_key) throw new Error("This file has no pool_key field.");
      const key = BigInt(parsed.pool_key);
      setPoolKey(key);
      setKeyName(file.name);
      setRegistrationStatus("checking");
      if (!factory) throw new Error("The vault factory is unavailable.");
      const { pool } = await factory.infrastructure();
      const [registeredKey] = await provider.callContract({
        contractAddress: pool,
        entrypoint: "get_public_key",
        calldata: [vault.address],
      });
      const onchainKey = BigInt(registeredKey ?? "0");
      setRegistrationStatus(
        onchainKey === 0n
          ? "not-registered"
          : onchainKey === poolPublicKey(key)
            ? "registered"
            : "different-key",
      );
    } catch (cause) {
      setPoolKey(null);
      setKeyName("");
      setRegistrationStatus("error");
      setError(cause instanceof Error ? cause.message : "Could not read the pool key status.");
    }
  }

  async function register() {
    if (!account || !address || !poolKey || !factory || registrationStatus !== "not-registered") return;
    setBusy(true);
    setOperation("register");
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
      setRegistrationStatus("registered");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not register the pool key.");
    } finally {
      setBusy(false);
      setOperation(null);
    }
  }

  async function postNav() {
    if (!account || !address || !poolKey || registrationStatus !== "registered" || !navTimingReady) return;
    setBusy(true);
    setOperation("nav");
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
        disclosure: HoldingsDisclosure;
      }>(guardianUrl, "/v1/nav", {
        vault: BigInt(vault.address),
        epoch,
        expires,
        leaderSignature,
        poolKey,
      });
      setResult({
        epoch: BigInt(posted.epoch),
        nav: BigInt(posted.nav),
        holdingsCommitment: BigInt(posted.holdingsCommitment),
        transactions: posted.transactions,
        disclosure: posted.disclosure,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: vaultKeys.summary(vault.address) }),
        queryClient.invalidateQueries({ queryKey: vaultKeys.checkpoints(vault.address) }),
      ]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not post NAV.");
    } finally {
      setBusy(false);
      setOperation(null);
    }
  }

  return (
    <section className="border-ink/10 space-y-3 border-t pt-5">
      <h3 className="text-ink text-[13px] font-medium">Pool key and NAV</h3>
      <p className="text-ink-2 text-[13px]">
        Upload the pool-key file downloaded when this vault was created. Demo mode exposes this key to the
        test pool and guardian; never reuse it for another vault. Key registration is one-time. Post each NAV
        yourself, or turn on automatic NAVs below and the guardian keeps the NAV fresh.
      </p>
      <input
        type="file"
        accept="application/json,.json"
        disabled={busy}
        className="text-ink-2 border-ink/15 bg-paper hover:border-ink/25 w-fit max-w-full rounded-xl border px-3 py-2 text-sm transition-colors disabled:cursor-not-allowed"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void readKey(file);
        }}
      />
      {keyName && <p className="text-muted text-xs">Loaded {keyName}</p>}
      <div className="flex flex-wrap gap-2">
        {registrationStatus !== "registered" && registrationStatus !== "different-key" && (
          <Button
            onClick={() => void register()}
            disabled={
              !poolKey ||
              !account ||
              busy ||
              registrationStatus === "checking" ||
              registrationStatus === "error"
            }
          >
            {operation === "register" ? "Registering…" : "Register pool key"}
          </Button>
        )}
        <Button
          onClick={() => void postNav()}
          disabled={!poolKey || !account || busy || registrationStatus !== "registered" || !navTimingReady}
        >
          {operation === "nav" ? "Posting NAV…" : "Post NAV"}
        </Button>
      </div>
      {vault.snapshot.epoch > 0n && !navTimingReady && (
        <Notice tone={timingError ? "error" : "info"}>
          {timingError
            ? `Could not verify NAV timing: ${describeError(timingError)}`
            : nextSnapshotAt !== null && currentBlock.data !== undefined
              ? `Post NAV will be available in ${formatDuration(nextSnapshotAt - currentBlock.data)}.`
              : "Checking whether another NAV snapshot can be taken…"}
        </Notice>
      )}
      {registrationStatus === "checking" && <Notice>Checking whether this pool key is registered…</Notice>}
      {registrationStatus === "registered" && (
        <Notice tone="success">Pool key is registered for this vault.</Notice>
      )}
      {registrationStatus === "not-registered" && (
        <Notice tone="warning">This pool key is not registered yet. Register it before posting NAV.</Notice>
      )}
      {registrationStatus === "different-key" && (
        <Notice tone="error">
          This vault is already registered with a different pool key. Upload the original key file; it cannot
          be replaced.
        </Notice>
      )}
      {registrationStatus === "error" && (
        <Notice tone="error">Could not check the pool-key registration status.</Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {result && (
        <Notice tone="success">
          Epoch {result.epoch.toString()} posted with demo NAV {result.nav.toString()} base-asset units. The
          NAV counts what the vault holds in the pool as well as in the vault itself.
        </Notice>
      )}
      {result?.disclosure && (
        <Button onClick={() => downloadDisclosure(result.disclosure)}>Download holdings disclosure</Button>
      )}
      {poolKey && registrationStatus === "registered" && (
        <AutoNav vault={vault} guardianUrl={guardianUrl} poolKey={poolKey} />
      )}
      <PastDisclosure vault={vault} guardianUrl={guardianUrl} />
    </section>
  );
}

const DAY = 86_400;
const AUTO_NAV_PERIODS = [
  { label: "30 days", seconds: 30 * DAY },
  { label: "90 days", seconds: 90 * DAY },
  { label: "180 days", seconds: 180 * DAY },
  { label: "1 year", seconds: 365 * DAY },
];

/**
 * DEMO: the leader's one-time consent for automatic NAVs. The leader signs the vault and an
 * expiry, and the pool key goes to the guardian, which then posts a NAV whenever the last one is
 * past half the vault's NAV age limit, until the consent ends.
 */
function AutoNav({
  vault,
  guardianUrl,
  poolKey,
}: {
  vault: VaultSummary;
  guardianUrl: string;
  poolKey: bigint;
}) {
  const { config } = useApp();
  const { account } = useWallet();
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState(AUTO_NAV_PERIODS[0]!.seconds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = useQuery({
    queryKey: ["vault", vault.address, "auto-nav", guardianUrl],
    queryFn: async () => {
      const list = await guardianPost<{ vault: string; until: string }[]>(guardianUrl, "/v1/auto-nav");
      const mine = list.find((v) => BigInt(v.vault) === BigInt(vault.address));
      return mine ? BigInt(mine.until) : null;
    },
  });
  const until = status.data ?? null;
  const on = until !== null && until > now();

  async function turnOn() {
    if (!account) return;
    setBusy(true);
    setError(null);
    try {
      const expires = BigInt(Math.floor(Date.now() / 1000) + period);
      const leaderSignature = await signApproval(
        account,
        config.chainId,
        BigInt(vault.address),
        autoNavMessage(BigInt(vault.address)),
        expires,
      );
      const res = await guardianPost<{ fresh?: { error?: string } }>(guardianUrl, "/v1/auto-nav", {
        vault: BigInt(vault.address),
        expires,
        leaderSignature,
        poolKey,
      });
      if (res.fresh?.error) setError(`Automatic NAVs are on, but the first NAV failed: ${res.fresh.error}`);
      await Promise.all([
        status.refetch(),
        queryClient.invalidateQueries({ queryKey: vaultKeys.summary(vault.address) }),
        queryClient.invalidateQueries({ queryKey: vaultKeys.checkpoints(vault.address) }),
      ]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not turn on automatic NAVs.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-ink/10 space-y-2 border-t pt-3">
      <p className="text-ink-2 text-[13px]">
        Automatic NAVs: sign once and the guardian posts a fresh NAV whenever the last one is half way to its
        age limit, so deposits never wait on a stale NAV.
      </p>
      {on && (
        <Notice tone="success">
          Automatic NAVs are on until {new Date(Number(until) * 1000).toLocaleDateString()}.
        </Notice>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="How long"
          value={period}
          onChange={(event) => setPeriod(Number(event.target.value))}
          disabled={busy}
          className="border-ink/15 bg-paper rounded-xl border px-3 py-2 text-sm"
        >
          {AUTO_NAV_PERIODS.map((p) => (
            <option key={p.seconds} value={p.seconds}>
              {p.label}
            </option>
          ))}
        </select>
        <Button onClick={() => void turnOn()} disabled={!account || busy}>
          {busy ? "Turning on…" : on ? "Extend automatic NAVs" : "Turn on automatic NAVs"}
        </Button>
      </div>
      {status.isError && <Notice tone="error">Could not read the automatic NAV status.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

/**
 * Fetches the holdings disclosure the guardian saved for an earlier NAV, so the leader can hand it
 * to an auditor. Only the vault's leader can get one: the request carries the leader's signature.
 */
function PastDisclosure({ vault, guardianUrl }: { vault: VaultSummary; guardianUrl: string }) {
  const { config } = useApp();
  const { account } = useWallet();
  const checkpoints = useCheckpoints();
  const epochs = [...(checkpoints.data ?? [])].reverse().map((c) => c.epoch);
  const [epoch, setEpoch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = epoch || epochs[0]?.toString() || "";

  async function fetchDisclosure() {
    if (!account || !chosen) return;
    setBusy(true);
    setError(null);
    try {
      const expires = BigInt(Math.floor(Date.now() / 1000) + 300);
      const leaderSignature = await signApproval(
        account,
        config.chainId,
        BigInt(vault.address),
        disclosureMessage(BigInt(vault.address), BigInt(chosen)),
        expires,
      );
      const d = await guardianPost<HoldingsDisclosure>(guardianUrl, "/v1/disclosure", {
        vault: BigInt(vault.address),
        epoch: BigInt(chosen),
        expires,
        leaderSignature,
      });
      downloadDisclosure(d);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setError(
        message.includes("no saved disclosure")
          ? `The guardian has no disclosure for epoch ${chosen}. It was posted before the guardian kept disclosures, or the guardian's storage was reset. Post a new NAV, then get the disclosure for that epoch.`
          : message || "Could not get the disclosure.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (epochs.length === 0) return null;
  return (
    <div className="border-ink/10 space-y-2 border-t pt-3">
      <p className="text-ink-2 text-[13px]">
        Holdings disclosure for an auditor: the amounts behind one proven NAV and the salt that opens its
        commitment. Anyone you give it to can check it on this page under Proven performance.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Epoch"
          value={chosen}
          onChange={(event) => setEpoch(event.target.value)}
          disabled={busy}
          className="border-ink/15 bg-paper rounded-xl border px-3 py-2 font-mono text-sm"
        >
          {epochs.map((e) => (
            <option key={e.toString()} value={e.toString()}>
              Epoch {e.toString()}
            </option>
          ))}
        </select>
        <Button onClick={() => void fetchDisclosure()} disabled={!account || busy}>
          {busy ? "Getting disclosure…" : "Get disclosure"}
        </Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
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
