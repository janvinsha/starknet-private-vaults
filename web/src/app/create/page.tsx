"use client";

import Link from "next/link";
import { useState, type ChangeEvent, type ReactNode } from "react";

import { useReadyToTransact } from "@/components/network-guard";
import { useApp } from "@/components/providers";
import { TransactionStatus } from "@/components/transaction-status";
import { Button, Card, Notice, fieldLabel } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useAllowedTokens } from "@/hooks/use-explorer";
import { useTransaction } from "@/hooks/use-transaction";
import { DEFAULT_FORM, poolKeyFile, randomSalt, readCreateForm, type CreateForm } from "@/lib/create-form";
import { createProblems, newPoolKey, nullifierKeyHash, type CreateVaultParams } from "@/lib/factory";
import { parseAddress, sameAddress } from "@/lib/felt";
import { shortAddress } from "@/lib/format";

const input =
  "border-line-strong bg-surface text-ink focus:border-accent focus:ring-accent h-10 w-full rounded-[3px] border px-3 outline-none focus:ring-1 sm:h-9";

type Key = { key: bigint; hash: bigint };

export default function CreateVaultPage() {
  const { factory, config } = useApp();
  const { address } = useWallet();
  const ready = useReadyToTransact();
  const tx = useTransaction();
  const allowed = useAllowedTokens();
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [asset, setAsset] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [guardian, setGuardian] = useState("");
  const [poolKey, setPoolKey] = useState<Key | null>(null);
  const [keySaved, setKeySaved] = useState(false);
  const [form, setForm] = useState<CreateForm>(DEFAULT_FORM);
  const [salt] = useState(randomSalt);
  const [touched, setTouched] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  const feeds = allowed.data ?? [];
  const chosenAsset = feeds.find((f) => sameAddress(f.token, asset || "0x0"));
  const read = readCreateForm(form, chosenAsset?.decimals ?? 18);
  const guardianAddress = parseAddress(guardian);

  const params: CreateVaultParams | null =
    "guards" in read
      ? {
          name,
          symbol,
          asset,
          tokens: extras,
          guardian: guardianAddress ?? "",
          nullifierKeyHash: poolKey?.hash ?? 0n,
          fees: read.fees,
          guards: read.guards,
          salt,
        }
      : null;
  const problems = params
    ? createProblems(params, address ?? null, feeds)
    : [`Check these fields: ${read.unreadable.join(", ")}.`];
  if (guardian.trim() && !guardianAddress) problems.unshift("The guardian address isn't a Starknet address.");
  if (poolKey && !keySaved) problems.push("Download the pool key and confirm you saved it.");

  const set = (key: keyof CreateForm) => (event: ChangeEvent<HTMLInputElement>) => {
    setForm((current) => ({ ...current, [key]: event.target.value }));
  };

  function makeKey() {
    const key = newPoolKey();
    setPoolKey({ key, hash: nullifierKeyHash(key) });
    setKeySaved(false);
  }

  function downloadKey() {
    if (!poolKey) return;
    const blob = new Blob([poolKeyFile(name.trim() || "vault", poolKey.key, poolKey.hash, config.network)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `veilfund-pool-key-${(symbol.trim() || "vault").toLowerCase()}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function create() {
    setTouched(true);
    if (!factory || !params || problems.length > 0 || !address) return;
    const hash = await tx.send([factory.createVaultCall(params)]);
    if (!hash) return;
    const led = await factory.vaultsOf(address);
    setCreated(led.at(-1) ?? null);
    // The key has done its job in this page; drop it from memory.
    setPoolKey(null);
  }

  if (!factory) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <h1 className="text-ink text-lg font-semibold tracking-tight">Create a vault</h1>
        <Notice tone="warning">
          The vault factory isn&apos;t deployed on Starknet {config.network} yet, so new vaults can&apos;t be
          created here. Once it is, set NEXT_PUBLIC_VAULT_FACTORY_ADDRESS and this page opens.
        </Notice>
      </div>
    );
  }

  if (created) {
    return (
      <div className="mx-auto max-w-xl space-y-5">
        <Card title="Your vault is live">
          <div className="space-y-3 text-sm">
            <p className="text-ink-2">
              {name.trim()} is at <span className="text-ink font-mono">{shortAddress(created)}</span> and you
              lead it. Next, lock your own stake on the vault page, then open its first NAV epoch so the
              guardian service can prove it.
            </p>
            <Link
              href={`/vaults/${created}`}
              className="bg-accent hover:bg-accent-ink inline-flex h-10 items-center rounded-[3px] px-3.5 font-medium text-white sm:h-9"
            >
              Open your vault
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h1 className="text-ink text-lg font-semibold tracking-tight">Create a vault</h1>
        <p className="text-ink-2 mt-0.5 text-sm">
          Your wallet becomes the leader. The vault&apos;s money lives as notes in the STRK20 privacy pool,
          every trade needs you and a guardian you name, and its NAV is proven before anyone can price shares
          off it. These terms are fixed once the vault exists.
        </p>
      </div>

      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Card title="Name and tokens">
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <Field id="vault-name" label="Vault name">
                <input
                  id="vault-name"
                  className={input}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={64}
                  placeholder="Blue chip rotation"
                />
              </Field>
              <Field id="vault-symbol" label="Share symbol">
                <input
                  id="vault-symbol"
                  className={`${input} font-mono`}
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value)}
                  maxLength={16}
                  placeholder="vBLUE"
                />
              </Field>
            </div>
            {allowed.isPending ? (
              <p className="text-muted font-mono text-xs">Reading the factory&apos;s token list…</p>
            ) : allowed.isError ? (
              <Notice tone="error">
                Could not read the factory&apos;s token list. Try again in a moment.
              </Notice>
            ) : (
              <>
                <Field id="vault-asset" label="Base asset: deposits, withdrawals and NAV are in this token">
                  <select
                    id="vault-asset"
                    className={input}
                    value={asset}
                    onChange={(e) => {
                      setAsset(e.target.value);
                      setExtras((current) => current.filter((t) => !sameAddress(t, e.target.value)));
                    }}
                  >
                    <option value="">Pick a token</option>
                    {feeds.map((f) => (
                      <option key={f.token} value={f.token}>
                        {f.symbol}
                      </option>
                    ))}
                  </select>
                </Field>
                <fieldset>
                  <legend className={fieldLabel}>
                    Other tokens the leader may trade into, up to 7. Each is priced by its oracle feed.
                  </legend>
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {feeds
                      .filter((f) => !asset || !sameAddress(f.token, asset))
                      .map((f) => (
                        <label key={f.token} className="text-ink flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={extras.some((t) => sameAddress(t, f.token))}
                            onChange={(e) =>
                              setExtras((current) =>
                                e.target.checked
                                  ? [...current, f.token]
                                  : current.filter((t) => !sameAddress(t, f.token)),
                              )
                            }
                          />
                          {f.symbol}
                        </label>
                      ))}
                  </div>
                </fieldset>
              </>
            )}
          </div>
        </Card>

        <Card title="Guardian and pool key">
          <div className="space-y-4 text-sm">
            <Field
              id="guardian"
              label="Guardian account: co-signs every trade within the vault's limits and proves each NAV"
            >
              <input
                id="guardian"
                className={`${input} font-mono`}
                value={guardian}
                onChange={(e) => setGuardian(e.target.value)}
                placeholder="0x…"
              />
            </Field>
            <div className="space-y-2">
              <p className="text-ink-2">
                The pool key opens the vault&apos;s notes. It&apos;s made here in your browser and never sent
                anywhere. The vault only stores its hash. You and the guardian service each keep a copy. If
                both are lost, the vault&apos;s funds can&apos;t move.
              </p>
              {poolKey ? (
                <div className="space-y-2">
                  <p className="text-ink font-mono text-xs break-all">
                    Key hash {`0x${poolKey.hash.toString(16)}`}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={downloadKey}>
                      Download the pool key
                    </Button>
                    <Button variant="secondary" onClick={makeKey}>
                      Make a new one
                    </Button>
                  </div>
                  <label className="text-ink flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={keySaved}
                      onChange={(e) => setKeySaved(e.target.checked)}
                    />
                    I saved the key file somewhere safe and will give the guardian service its copy privately.
                  </label>
                </div>
              ) : (
                <Button variant="secondary" onClick={makeKey}>
                  Make the pool key
                </Button>
              )}
            </div>
          </div>
        </Card>

        <Card title="Fees, paid to you">
          <div className="grid grid-cols-3 gap-3">
            <PercentField
              id="fee-entry"
              label="On deposit"
              value={form.entryFee}
              onChange={set("entryFee")}
            />
            <PercentField
              id="fee-exit"
              label="On withdrawal"
              value={form.exitFee}
              onChange={set("exitFee")}
            />
            <PercentField
              id="fee-yearly"
              label="Per year"
              value={form.managementFee}
              onChange={set("managementFee")}
            />
          </div>
          <p className="text-muted mt-2 text-xs">Up to 5% each.</p>
        </Card>

        <Card title="Risk limits followers can rely on">
          <div className="grid gap-4 sm:grid-cols-2">
            <PercentField
              id="loss-stop"
              label="Loss stop: trading halts after this drop from the peak"
              value={form.lossStop}
              onChange={set("lossStop")}
            />
            <PercentField
              id="leader-stake"
              label="Your locked stake needed before trading"
              value={form.leaderStake}
              onChange={set("leaderStake")}
            />
            <PercentField
              id="max-trade"
              label="Largest single trade, share of the vault"
              value={form.maxTrade}
              onChange={set("maxTrade")}
            />
            <PercentField
              id="slippage"
              label="Max slippage per trade against the oracle"
              value={form.maxSlippage}
              onChange={set("maxSlippage")}
            />
            <UnitField
              id="nav-age"
              label="NAV must be re-proven within"
              unit="hours"
              value={form.maxNavAgeHours}
              onChange={set("maxNavAgeHours")}
            />
            <UnitField
              id="epoch-gap"
              label="Minimum time between NAV epochs"
              unit="hours"
              value={form.minEpochHours}
              onChange={set("minEpochHours")}
            />
            <UnitField
              id="escape-delay"
              label="Escape hatch opens after a withdrawal waits"
              unit="days"
              value={form.escapeDelayDays}
              onChange={set("escapeDelayDays")}
            />
            <UnitField
              id="unshield"
              label="Guardian's window to unshield in escape mode"
              unit="days"
              value={form.unshieldWindowDays}
              onChange={set("unshieldWindowDays")}
            />
            <PercentField
              id="payout"
              label="Payout tolerance on withdrawals"
              value={form.payoutTolerance}
              onChange={set("payoutTolerance")}
            />
            <div />
            <UnitField
              id="vault-cap"
              label="Vault cap, blank for none"
              unit={chosenAsset?.symbol ?? "tokens"}
              value={form.vaultCap}
              onChange={set("vaultCap")}
            />
            <UnitField
              id="depositor-cap"
              label="Per-depositor cap, blank for none"
              unit={chosenAsset?.symbol ?? "tokens"}
              value={form.depositorCap}
              onChange={set("depositorCap")}
            />
          </div>
        </Card>

        {touched && problems.length > 0 && (
          <Notice tone="warning">
            {problems.map((problem) => (
              <span key={problem} className="block">
                {problem}
              </span>
            ))}
          </Notice>
        )}
        <Button type="submit" className="w-full" disabled={!address || !ready || tx.busy}>
          {address ? "Create vault" : "Connect a wallet to create a vault"}
        </Button>
        <TransactionStatus state={tx.state} successText="Vault created." />
      </form>
    </div>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className={fieldLabel}>
        {label}
      </label>
      {children}
    </div>
  );
}

function UnitField({
  id,
  label,
  unit,
  value,
  onChange,
}: {
  id: string;
  label: string;
  unit: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className={fieldLabel}>
        {label}
      </label>
      <div className="border-line-strong focus-within:border-accent flex h-10 rounded-[3px] border sm:h-9">
        <input
          id={id}
          inputMode="decimal"
          className="min-w-0 flex-1 bg-transparent px-3 font-mono outline-none"
          value={value}
          onChange={onChange}
        />
        <span className="border-line text-muted flex items-center border-l px-2.5 font-mono text-xs">
          {unit}
        </span>
      </div>
    </div>
  );
}

function PercentField(props: {
  id: string;
  label: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return <UnitField {...props} unit="%" />;
}
