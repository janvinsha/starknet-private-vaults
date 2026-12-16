"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { useApp } from "@/components/providers";
import { Amount, Button, Card, Notice, fieldLabel } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useTransaction } from "@/hooks/use-transaction";
import { formatBps, formatUnits, parseUnits } from "@/lib/format";
import { PrivateVaultClient, returnBps } from "@/lib/private-vault-client";
import { privateBalance, privateDeposit, supportsStrk20 } from "@/lib/strk20";

const PRIVATE_VAULT = process.env.NEXT_PUBLIC_PRIVATE_VAULT_ADDRESS ?? "";

export default function PrivateVaultPage() {
  if (!PRIVATE_VAULT) {
    return <Notice tone="warning">Set NEXT_PUBLIC_PRIVATE_VAULT_ADDRESS to show the private vault.</Notice>;
  }
  return <PrivateVault address={PRIVATE_VAULT} />;
}

function PrivateVault({ address }: { address: string }) {
  const { provider } = useApp();
  const client = useMemo(() => new PrivateVaultClient(address, provider), [address, provider]);
  const data = useQuery({
    queryKey: ["vault", "private", address],
    queryFn: async () => {
      const [asset, flags, record, checkpoints] = await Promise.all([
        client.asset(),
        client.flags(),
        client.trackRecord(),
        client.recentCheckpoints(12),
      ]);
      return { asset, flags, record, checkpoints };
    },
  });

  if (data.isPending) return <Card title="Private vault">Loading…</Card>;
  if (data.isError) return <Notice tone="error">Could not read the private vault.</Notice>;
  const { asset, flags, record, checkpoints } = data.data;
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
          <table className="w-full text-sm">
            <thead className="text-muted text-left text-xs">
              <tr>
                <th className="px-4 py-2">Epoch</th>
                <th className="px-4 py-2">Proven at</th>
                <th className="px-4 py-2 text-right">Value</th>
              </tr>
            </thead>
            <tbody>
              {[...checkpoints].reverse().map((cp) => (
                <tr key={cp.epoch.toString()} className="border-line border-t">
                  <td className="px-4 py-2 font-mono">{cp.epoch.toString()}</td>
                  <td className="px-4 py-2">{new Date(Number(cp.timestamp) * 1000).toLocaleString()}</td>
                  <td className="px-4 py-2 text-right">
                    <Amount value={formatUnits(cp.nav, asset.decimals)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
        <DepositCard client={client} asset={asset} disabled={flags.escapeMode || !flags.navFresh} />
        <WithdrawCard client={client} shareDecimals={asset.decimals + 3} />
      </div>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted text-xs">{label}</dt>
      <dd className="text-ink mt-1 font-semibold">{children}</dd>
    </div>
  );
}

function DepositCard({
  client,
  asset,
  disabled,
}: {
  client: PrivateVaultClient;
  asset: { address: string; decimals: number };
  disabled: boolean;
}) {
  const { account, address } = useWallet();
  const { send, busy, state } = useTransaction();
  const [text, setText] = useState("");
  const [usePrivate, setUsePrivate] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const amount = parseUnits(text, asset.decimals);
  const canPrivate = supportsStrk20(account);
  const balance = useQuery({
    queryKey: ["strk20", "balance", asset.address, address],
    enabled: canPrivate,
    queryFn: () => privateBalance(account as never, asset.address),
  });

  async function submit() {
    if (!amount || !address) return;
    setMessage(null);
    if (usePrivate) {
      if (!supportsStrk20(account)) {
        setMessage("This wallet does not support private STRK20 transfers yet.");
        return;
      }
      try {
        const result = await privateDeposit(account, asset.address, amount, (receiver) =>
          client.depositCalls(asset.address, amount, receiver, 0n),
        );
        setMessage(`Deposited from your private account ${result.shadow.slice(0, 10)}…`);
      } catch (cause) {
        setMessage(cause instanceof Error ? cause.message : "Private deposit failed.");
      }
      return;
    }
    await send(client.depositCalls(asset.address, amount, address, 0n));
  }

  return (
    <Card title="Deposit">
      <label className={fieldLabel} htmlFor="private-amount">
        Amount
      </label>
      <input
        id="private-amount"
        className="border-line-strong h-9 w-full rounded-[3px] border px-3 font-mono"
        value={text}
        onChange={(e) => setText(e.target.value)}
        inputMode="decimal"
      />
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={usePrivate} onChange={(e) => setUsePrivate(e.target.checked)} />
        Deposit privately from my STRK20 balance
      </label>
      {usePrivate && canPrivate && balance.data !== undefined && (
        <p className="text-muted mt-1 text-xs">
          Private balance: {formatUnits(balance.data, asset.decimals)}
        </p>
      )}
      {usePrivate && !canPrivate && account && (
        <p className="text-muted mt-1 text-xs">
          Your wallet has no STRK20 support yet. Untick to deposit publicly.
        </p>
      )}
      <Button className="mt-4 w-full" disabled={disabled || busy || !amount || !account} onClick={submit}>
        Deposit
      </Button>
      {message && <p className="mt-2 text-xs">{message}</p>}
      {state.status === "error" && <p className="mt-2 text-xs">{state.message}</p>}
    </Card>
  );
}

function WithdrawCard({ client, shareDecimals }: { client: PrivateVaultClient; shareDecimals: number }) {
  const { address } = useWallet();
  const { send, busy } = useTransaction();
  const [text, setText] = useState("");
  const shares = parseUnits(text, shareDecimals);

  return (
    <Card title="Request a withdrawal">
      <p className="text-muted mb-3 text-xs">
        Requests are paid at the next proven value. If one is not paid within the escape delay, anyone can
        open the escape hatch.
      </p>
      <label className={fieldLabel} htmlFor="withdraw-shares">
        Shares
      </label>
      <input
        id="withdraw-shares"
        className="border-line-strong h-9 w-full rounded-[3px] border px-3 font-mono"
        value={text}
        onChange={(e) => setText(e.target.value)}
        inputMode="decimal"
      />
      <Button
        variant="secondary"
        className="mt-4 w-full"
        disabled={busy || !shares || !address}
        onClick={() => shares && address && send([client.requestWithdrawalCall(shares, address)])}
      >
        Request withdrawal
      </Button>
    </Card>
  );
}
