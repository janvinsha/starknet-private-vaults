"use client";

import { useEffect, useState } from "react";

import { useApp } from "@/components/providers";
import { useReadyToTransact } from "@/components/network-guard";
import { TransactionStatus } from "@/components/transaction-status";
import { Button, Card, Notice } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { usePrivateVaultClient, type PrivateOverview } from "@/hooks/use-private-vault";
import { useTransaction } from "@/hooks/use-transaction";
import { DEPLOYMENT } from "@/lib/deployment";
import { describeError } from "@/lib/errors";
import { formatUnits } from "@/lib/format";
import { nextStep, planProve, publicNav, testReport } from "@/lib/nav-operator";
import { FeltReader, type NumberedWithdrawal } from "@/lib/private-vault-client";

function useNow(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * Guardian controls for the test deployment: take a snapshot, then prove its NAV with a test fact
 * and pay pending withdrawals in the same transaction. Shown only to the guardian, and only while
 * the vault checks proofs against the test registry.
 */
export function OperatorCard({ vault, pending }: { vault: PrivateOverview; pending: NumberedWithdrawal[] }) {
  const { provider } = useApp();
  const { address } = useWallet();
  const client = usePrivateVaultClient();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  const now = useNow();
  const [summary, setSummary] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  if (!address || BigInt(address) !== BigInt(vault.guardian) || !vault.testProofs) return null;

  const provenEpoch = vault.latest?.epoch ?? 0n;
  const step = nextStep(vault.snapshot, provenEpoch, vault.guards);
  const wait = step.kind === "snapshot" ? Math.max(0, step.readyAt - now) : 0;

  async function prove() {
    setPlanning(true);
    setPlanError(null);
    setSummary(null);
    try {
      const snapshot = await client.latestSnapshot();
      const [nav, programHash, fees, requests, vaultBalance] = await Promise.all([
        publicNav(provider, client, vault.asset.address),
        client.navProgramHash(),
        client.feeConfig(),
        client.withdrawals(),
        provider
          .callContract({
            contractAddress: vault.asset.address,
            entrypoint: "balance_of",
            calldata: [client.vaultAddress],
          })
          .then((result) => new FeltReader(result).u256()),
      ]);
      // The proof fact covers the exact output the vault expects for this report.
      const expectedOutput = await client.expectedNavOutput(testReport(snapshot.epoch, nav));
      const plan = planProve({
        deployment: DEPLOYMENT,
        vault: client,
        asset: vault.asset.address,
        snapshot,
        nav,
        programHash,
        expectedOutput,
        fees,
        pending: requests.filter((r) => r.status === "pending"),
        vaultAssetBalance: vaultBalance,
      });
      setPlanning(false);
      const ok = await tx.send(plan.calls);
      if (ok) {
        const paid = plan.paid.length;
        setSummary(
          `Epoch ${snapshot.epoch} proven at ${formatUnits(nav, vault.asset.decimals)} ${vault.asset.symbol}. ` +
            (paid ? `Paid ${paid} withdrawal${paid === 1 ? "" : "s"}.` : "No withdrawals to pay.") +
            (plan.skipped.length ? ` ${plan.skipped.length} left for the next checkpoint.` : ""),
        );
      }
    } catch (cause) {
      setPlanError(describeError(cause));
    } finally {
      setPlanning(false);
    }
  }

  return (
    <Card title="Guardian: checkpoint">
      <p className="text-ink-2 text-xs">
        A checkpoint takes a snapshot of the vault, proves its value, then pays the withdrawal requests made
        before the snapshot. On this test deployment the proof is a test fact you register yourself.
      </p>
      <p className="text-ink-2 mt-2 text-xs">
        Pending requests: {pending.length}. Last proven epoch: {provenEpoch.toString()}.
      </p>
      {step.kind === "snapshot" ? (
        <Button
          className="mt-3 w-full"
          disabled={!ready || tx.busy || wait > 0 || vault.flags.escapeMode}
          onClick={() => {
            setSummary(null);
            void tx.send([client.snapshotCall()]);
          }}
        >
          {wait > 0 ? `Step 1: snapshot (ready in ${wait}s)` : "Step 1: take a snapshot"}
        </Button>
      ) : (
        <Button className="mt-3 w-full" disabled={!ready || tx.busy || planning} onClick={prove}>
          {planning ? "Preparing…" : `Step 2: prove epoch ${step.epoch.toString()} and pay requests`}
        </Button>
      )}
      <div className="mt-3 space-y-2">
        <TransactionStatus state={tx.state} successText="Done." />
        {planError && <Notice tone="error">{planError}</Notice>}
        {summary && <Notice tone="success">{summary}</Notice>}
      </div>
    </Card>
  );
}
