import { parseUnits } from "./format";
import { percentToBps } from "./percent";
import type { FeeConfig, Guards } from "./vault";

/** The create-vault form as a person types it: percentages, hours, days and whole-token caps. */
export type CreateForm = {
  entryFee: string;
  exitFee: string;
  managementFee: string;
  maxNavAgeHours: string;
  minEpochHours: string;
  lossStop: string;
  leaderStake: string;
  payoutTolerance: string;
  vaultCap: string;
  depositorCap: string;
  escapeDelayDays: string;
  unshieldWindowDays: string;
  maxTrade: string;
  maxSlippage: string;
};

/** Defaults for a cautious vault. Every one stays inside the contract limits. */
export const DEFAULT_FORM: CreateForm = {
  entryFee: "0.5",
  exitFee: "0.5",
  managementFee: "2",
  maxNavAgeHours: "24",
  minEpochHours: "1",
  lossStop: "20",
  leaderStake: "1",
  payoutTolerance: "0.5",
  vaultCap: "",
  depositorCap: "",
  escapeDelayDays: "3",
  unshieldWindowDays: "2",
  maxTrade: "25",
  maxSlippage: "1",
};

const HOUR = 3_600;
const DAY = 86_400;

/** A positive decimal with up to two places, like "1.5", into whole seconds. */
export function durationToSeconds(text: string, unit: number): bigint | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole = "0", fraction = ""] = trimmed.split(".");
  return ((BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))) * BigInt(unit)) / 100n;
}

/** A cap in whole tokens; blank means no cap. */
const cap = (text: string, decimals: number) => (text.trim() === "" ? 0n : parseUnits(text, decimals));

/** Turns the typed form into contract values, or names the fields it can't read. */
export function readCreateForm(
  form: CreateForm,
  assetDecimals: number,
): { fees: FeeConfig; guards: Guards; unreadable: [] } | { unreadable: string[] } {
  const pct = {
    "Entry fee": percentToBps(form.entryFee),
    "Exit fee": percentToBps(form.exitFee),
    "Management fee": percentToBps(form.managementFee),
    "Loss stop": percentToBps(form.lossStop),
    "Leader stake": percentToBps(form.leaderStake),
    "Payout tolerance": percentToBps(form.payoutTolerance),
    "Largest trade": percentToBps(form.maxTrade),
    Slippage: percentToBps(form.maxSlippage),
  };
  const time = {
    "NAV age limit": durationToSeconds(form.maxNavAgeHours, HOUR),
    "Time between epochs": durationToSeconds(form.minEpochHours, HOUR),
    "Escape delay": durationToSeconds(form.escapeDelayDays, DAY),
    "Unshield window": durationToSeconds(form.unshieldWindowDays, DAY),
  };
  const caps = {
    "Vault cap": cap(form.vaultCap, assetDecimals),
    "Per-depositor cap": cap(form.depositorCap, assetDecimals),
  };
  const unreadable = [...Object.entries(pct), ...Object.entries(time), ...Object.entries(caps)]
    .filter(([, value]) => value === null)
    .map(([name]) => name);
  if (unreadable.length > 0) return { unreadable };
  return {
    unreadable: [],
    fees: {
      entryFeeBps: pct["Entry fee"]!,
      exitFeeBps: pct["Exit fee"]!,
      managementFeeBps: pct["Management fee"]!,
    },
    guards: {
      maxNavAge: time["NAV age limit"]!,
      minEpochInterval: time["Time between epochs"]!,
      lossStopBps: pct["Loss stop"]!,
      minLeaderStakeBps: pct["Leader stake"]!,
      payoutToleranceBps: pct["Payout tolerance"]!,
      vaultDepositCap: caps["Vault cap"]!,
      depositorCap: caps["Per-depositor cap"]!,
      escapeDelay: time["Escape delay"]!,
      escapeUnshieldWindow: time["Unshield window"]!,
      maxTradeBps: pct["Largest trade"]!,
      maxSlippageBps: pct["Slippage"]!,
    },
  };
}

/** A random 64-bit salt, so the same leader can open many vaults. */
export function randomSalt(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return bytes.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n) || 1n;
}

/** The file the leader keeps: the pool key opens the vault's notes, so it must never be lost or shared widely. */
export function poolKeyFile(vaultName: string, key: bigint, keyHash: bigint, network: string): string {
  return JSON.stringify(
    {
      warning:
        "This key opens every note this vault holds in the STRK20 pool. Keep it offline. Only you and the guardian service should hold it. If both copies are lost, the vault's funds cannot be moved.",
      vault_name: vaultName,
      network,
      pool_key: `0x${key.toString(16)}`,
      nullifier_key_hash: `0x${keyHash.toString(16)}`,
    },
    null,
    2,
  );
}
