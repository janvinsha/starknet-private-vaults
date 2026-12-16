"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { useApp } from "@/components/providers";
import { Amount, Button, Card, Notice, fieldLabel } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useTransaction } from "@/hooks/use-transaction";
import { privateVaultAddress } from "@/lib/deployments";
import { formatBps, formatUnits, parseUnits } from "@/lib/format";
import { PrivateVaultClient, returnBps } from "@/lib/private-vault-client";
import {
  STRK20_CONTRACTS,
  privateBalance,
  privateDepositActions,
  reshieldActions,
  runStrk20,
  shadowAccount,
  shadowCallActions,
  supportsStrk20,
} from "@/lib/strk20";

export default function PrivateVaultPage() {
  const { config } = useApp();
  const address = privateVaultAddress(config.network, process.env.NEXT_PUBLIC_PRIVATE_VAULT_ADDRESS);
  if (!address) {
    return <Notice tone="warning">Set NEXT_PUBLIC_PRIVATE_VAULT_ADDRESS to show the private vault.</Notice>;
  }
  return <PrivateVault address={address} />;
}

function PrivateVault({ address }: { address: string }) {
  const { provider, config } = useApp();
  const client = useMemo(() => new PrivateVaultClient(address, provider), [address, provider]);
  const strk20 = STRK20_CONTRACTS[config.network];
  const data = useQuery({
    queryKey: ["vault", "private", address],
    queryFn: async () => {
      const [asset, flags, record, checkpoints, vaultAccount, navReporter] = await Promise.all([
        client.asset(),
        client.flags(),
        client.trackRecord(),
        client.recentCheckpoints(12),
        client.vaultAccount(),
        client.navReporter(),
      ]);
      // Whether the vault account holds a key in the pool: without one it cannot own notes.
      const key = await provider
        .callContract({
          contractAddress: strk20.pool,
          entrypoint: "get_public_key",
          calldata: [vaultAccount],
        })
        .then((r) => BigInt(r[0] ?? "0x0"))
        .catch(() => null);
      const pool = { vaultAccount, navReporter, registered: key === null ? null : key !== 0n };
      return { asset, flags, record, checkpoints, pool };
    },
  });

  if (data.isPending) return <Card title="Private vault">Loading…</Card>;
  if (data.isError) return <Notice tone="error">Could not read the private vault.</Notice>;
  const { asset, flags, record, checkpoints, pool } = data.data;
  const latest = checkpoints.at(-1);

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="grid gap-5">
        <Card title="Proven track record">
          <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
            <Stat label="Value (last proof)">
              <Amount value={latest ? formatUnits(latest.nav, asset.decimals) : "–"} />
            </Stat>
            <Stat label="Return since start">
              {formatBps(returnBps(record.firstSharePriceWad, record.latestSharePriceWad))}
            </Stat>
            <Stat label="Max drawdown">{formatBps(record.maxDrawdownBps)}</Stat>
            <Stat label="Proofs">{record.checkpoints.toString()}</Stat>
          </dl>
          <p className="text-muted mt-3 text-xs">
            Each figure comes from a proof checked on chain. The holdings behind it stay private.
          </p>
        </Card>
        <Card title="Checkpoints" flush>
          <div className="overflow-x-auto">
            <table className="w-full text-sm whitespace-nowrap">
              <thead className="text-muted text-left text-xs">
                <tr>
                  <th className="px-4 py-2">Epoch</th>
                  <th className="px-4 py-2">Snapshot</th>
                  <th className="px-4 py-2">Proof block</th>
                  <th className="px-4 py-2 text-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {[...checkpoints].reverse().map((cp) => (
                  <tr key={cp.epoch.toString()} className="border-line border-t">
                    <td className="px-4 py-2 font-mono">{cp.epoch.toString()}</td>
                    <td className="px-4 py-2">{new Date(Number(cp.timestamp) * 1000).toLocaleString()}</td>
                    <td className="px-4 py-2 font-mono">{cp.proofBlock.toString()}</td>
                    <td className="px-4 py-2 text-right">
                      <Amount value={formatUnits(cp.nav, asset.decimals)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
      <div className="grid gap-5">
        {flags.escapeMode && (
          <Notice tone="warning">
            The escape hatch is open. Deposits are off and holders can redeem in kind.
          </Notice>
        )}
        {!flags.navFresh && (
          <Notice tone="warning">The last proof is too old. Deposits wait for the next one.</Notice>
        )}
        <PoolCard pool={pool} poolAddress={strk20.pool} />
        <DepositCard
          client={client}
          asset={asset}
          anonymizer={strk20.shadowAnonymizer}
          disabled={flags.escapeMode || !flags.navFresh}
        />
        <WithdrawCard client={client} asset={asset} anonymizer={strk20.shadowAnonymizer} />
      </div>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted text-xs">{label}</dt>
      <dd className="text-ink mt-1 font-semibold break-words">{children}</dd>
    </div>
  );
}

const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-4)}`;

function PoolCard({
  pool,
  poolAddress,
}: {
  pool: { vaultAccount: string; navReporter: string; registered: boolean | null };
  poolAddress: string;
}) {
  return (
    <Card title="STRK20 pool">
      <dl className="grid gap-2 text-xs">
        <Row label="Pool">{short(poolAddress)}</Row>
        <Row label="Vault account">{short(pool.vaultAccount)}</Row>
        <Row label="NAV reporter">{short(pool.navReporter)}</Row>
        <Row label="Account key in pool">
          {pool.registered === null
            ? "Could not read"
            : pool.registered
              ? "Registered"
              : "Not registered yet"}
        </Row>
      </dl>
      <p className="text-muted mt-3 text-xs">
        Trades settle into the vault account&apos;s private notes. Each proof checks those notes against the
        pool at the snapshot&apos;s block.
      </p>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-right font-mono break-all">{children}</dd>
    </div>
  );
}

/** The connected wallet's shadow account for this app, or null without STRK20 support. */
function useShadow(anonymizer: string | null) {
  const { provider } = useApp();
  const { account, address } = useWallet();
  const canPrivate = supportsStrk20(account) && anonymizer !== null;
  const shadow = useQuery({
    queryKey: ["strk20", "shadow", anonymizer, address],
    enabled: canPrivate,
    queryFn: () => shadowAccount(account as never, provider, anonymizer!),
  });
  return { canPrivate, shadow: shadow.data?.address ?? null, account, address };
}

function DepositCard({
  client,
  asset,
  anonymizer,
  disabled,
}: {
  client: PrivateVaultClient;
  asset: { address: string; decimals: number };
  anonymizer: string | null;
  disabled: boolean;
}) {
  const { send, busy, state } = useTransaction();
  const { canPrivate, shadow, account, address } = useShadow(anonymizer);
  const [text, setText] = useState("");
  const [usePrivate, setUsePrivate] = useState(true);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const amount = parseUnits(text, asset.decimals);
  const balance = useQuery({
    queryKey: ["strk20", "balance", asset.address, address],
    enabled: canPrivate,
    queryFn: () => privateBalance(account as never, asset.address),
  });

  async function submit() {
    if (!amount || !address) return;
    setMessage(null);
    if (!usePrivate) {
      await send(client.depositCalls(asset.address, amount, address, 0n));
      return;
    }
    if (!supportsStrk20(account) || !shadow) {
      setMessage("This wallet does not support private STRK20 transactions yet.");
      return;
    }
    setWorking(true);
    try {
      const actions = privateDepositActions(asset.address, amount, shadow, (receiver) =>
        client.depositCalls(asset.address, amount, receiver, 0n),
      );
      const hash = await runStrk20(account, actions);
      setMessage(`Sent privately from your shadow account ${short(shadow)}. Transaction ${short(hash)}.`);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Private deposit failed.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <Card title="Deposit">
      <label className={fieldLabel} htmlFor="private-amount">
        Amount
      </label>
      <input
        id="private-amount"
        className="border-line-strong h-10 w-full rounded-[3px] border px-3 font-mono sm:h-9"
        value={text}
        onChange={(e) => setText(e.target.value)}
        inputMode="decimal"
      />
      <label className="mt-3 flex items-start gap-2 py-1 text-sm">
        <input type="checkbox" checked={usePrivate} onChange={(e) => setUsePrivate(e.target.checked)} />
        Deposit privately from my STRK20 balance
      </label>
      {usePrivate && canPrivate && balance.data !== undefined && (
        <p className="text-muted mt-1 text-xs">
          Private balance: {formatUnits(balance.data, asset.decimals)}
        </p>
      )}
      {usePrivate && canPrivate && shadow && (
        <p className="text-muted mt-1 text-xs">Shares go to your shadow account {short(shadow)}.</p>
      )}
      {usePrivate && !canPrivate && account && (
        <p className="text-muted mt-1 text-xs">
          Private deposits need a wallet with STRK20 support on this network. Untick to deposit publicly.
        </p>
      )}
      <Button
        className="mt-4 w-full"
        disabled={disabled || busy || working || !amount || !account}
        onClick={submit}
      >
        {working ? "Proving…" : "Deposit"}
      </Button>
      {message && <p className="mt-2 text-xs">{message}</p>}
      {state.status === "error" && <p className="mt-2 text-xs">{state.message}</p>}
    </Card>
  );
}

function WithdrawCard({
  client,
  asset,
  anonymizer,
}: {
  client: PrivateVaultClient;
  asset: { address: string; decimals: number };
  anonymizer: string | null;
}) {
  const shareDecimals = asset.decimals + 3;
  const { send, busy } = useTransaction();
  const { canPrivate, shadow, account, address } = useShadow(anonymizer);
  const [text, setText] = useState("");
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const shares = parseUnits(text, shareDecimals);
  const holdings = useQuery({
    queryKey: ["vault", "private", "shadow-shares", client.address, shadow],
    enabled: !!shadow,
    queryFn: () => client.shareBalance(shadow!),
  });
  const privateShares = holdings.data ?? 0n;

  async function privately(build: () => ReturnType<typeof shadowCallActions>, done: string) {
    if (!supportsStrk20(account)) return;
    setMessage(null);
    setWorking(true);
    try {
      const hash = await runStrk20(account, build());
      setMessage(`${done} Transaction ${short(hash)}.`);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "The private transaction failed.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <Card title="Request a withdrawal">
      <p className="text-muted mb-3 text-xs">
        Requests are paid at the next proven value. If one is not paid within the escape delay, anyone can
        open the escape hatch.
      </p>
      {canPrivate && shadow && (
        <p className="text-muted mb-3 text-xs">
          Your shadow account holds {formatUnits(privateShares, shareDecimals)} shares.
        </p>
      )}
      <label className={fieldLabel} htmlFor="withdraw-shares">
        Shares
      </label>
      <input
        id="withdraw-shares"
        className="border-line-strong h-10 w-full rounded-[3px] border px-3 font-mono sm:h-9"
        value={text}
        onChange={(e) => setText(e.target.value)}
        inputMode="decimal"
      />
      {canPrivate && shadow && privateShares > 0n ? (
        <div className="mt-4 grid gap-2">
          <Button
            variant="secondary"
            disabled={working || !shares || shares > privateShares}
            onClick={() =>
              shares &&
              privately(
                () => shadowCallActions([client.requestWithdrawalCall(shares, shadow)]),
                "Withdrawal requested from your shadow account.",
              )
            }
          >
            Request privately
          </Button>
          <Button
            variant="secondary"
            disabled={working || !address}
            onClick={() =>
              address &&
              privately(
                () => reshieldActions(asset.address, address, client.address),
                "Paid USDC moved back into your private balance.",
              )
            }
          >
            Move paid USDC back to private
          </Button>
        </div>
      ) : (
        <Button
          variant="secondary"
          className="mt-4 w-full"
          disabled={busy || !shares || !address}
          onClick={() => shares && address && send([client.requestWithdrawalCall(shares, address)])}
        >
          Request withdrawal
        </Button>
      )}
      {message && <p className="mt-2 text-xs">{message}</p>}
    </Card>
  );
}
