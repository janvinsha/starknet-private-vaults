import { DEPLOYMENT, type ContractKey, type PrivateDeployment } from "@/lib/deployment";
import type { WireCall } from "@/lib/test-account-client";

/**
 * What the local test account will sign. It only calls the deployment's own contracts, and only
 * the entrypoints the vault app uses, so a stray page that reaches the dev server cannot make it
 * send funds anywhere else.
 */

const MAX_CALLS = 12;
const FELT = /^(0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/;

const ALLOWED: Partial<Record<ContractKey, readonly string[]>> = {
  usdc: ["approve", "mint"],
  vault: [
    "deposit",
    "deposit_leader_stake",
    "request_withdrawal",
    "cancel_withdrawal",
    "snapshot",
    "submit_nav",
    "fulfill_withdrawal",
  ],
};

/** Test stand-ins the operator panel feeds when the deployment uses mocks. */
const MOCK_ONLY: Partial<Record<ContractKey, readonly string[]>> = {
  pool: ["add_root"],
  registry: ["register_fact"],
};

function keyOf(address: string, deployment: PrivateDeployment): ContractKey | null {
  let value: bigint;
  try {
    value = BigInt(address);
  } catch {
    return null;
  }
  for (const [key, known] of Object.entries(deployment.contracts)) {
    if (BigInt(known) === value) return key as ContractKey;
  }
  return null;
}

export type PolicyResult = { ok: true; calls: WireCall[] } | { ok: false; error: string };

export function checkCalls(
  raw: unknown,
  signer: string,
  deployment: PrivateDeployment = DEPLOYMENT,
): PolicyResult {
  const calls = (raw as { calls?: unknown })?.calls;
  if (!Array.isArray(calls) || calls.length === 0) return { ok: false, error: "No calls to send." };
  if (calls.length > MAX_CALLS) return { ok: false, error: `At most ${MAX_CALLS} calls at once.` };

  const checked: WireCall[] = [];
  for (const item of calls as Partial<WireCall>[]) {
    const { contractAddress, entrypoint, calldata } = item ?? {};
    if (typeof contractAddress !== "string" || typeof entrypoint !== "string" || !Array.isArray(calldata)) {
      return { ok: false, error: "Each call needs contractAddress, entrypoint and calldata." };
    }
    if (!calldata.every((felt) => typeof felt === "string" && FELT.test(felt))) {
      return { ok: false, error: `Calldata for ${entrypoint} must be felts.` };
    }
    const key = keyOf(contractAddress, deployment);
    if (!key) return { ok: false, error: "The test account only calls this deployment's contracts." };
    const allowed = [...(ALLOWED[key] ?? []), ...(deployment.mocks ? (MOCK_ONLY[key] ?? []) : [])];
    if (!allowed.includes(entrypoint)) {
      return { ok: false, error: `The test account does not call ${entrypoint} on the ${key} contract.` };
    }
    if (
      key === "usdc" &&
      entrypoint === "approve" &&
      BigInt(calldata[0] ?? "0") !== BigInt(deployment.contracts.vault)
    ) {
      return { ok: false, error: "The test account only approves the vault." };
    }
    if (key === "usdc" && entrypoint === "mint" && BigInt(calldata[0] ?? "0") !== BigInt(signer)) {
      return { ok: false, error: "The test account only mints test USDC to itself." };
    }
    checked.push({ contractAddress, entrypoint, calldata: calldata as string[] });
  }
  return { ok: true, calls: checked };
}

/** Same-origin check for requests to the dev server: blocks other sites in the same browser. */
export function isSameOrigin(headers: { get(name: string): string | null }): boolean {
  const site = headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = headers.get("origin");
  const host = headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
