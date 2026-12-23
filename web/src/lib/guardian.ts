import { ec, hash, typedData, type AccountInterface, type Call, type TypedData } from "starknet";

import { toAddress } from "./felt";

export function shortStringFelt(text: string): bigint {
  if (text.length > 31 || !/^[\x00-\x7f]*$/.test(text)) throw new Error("bad short string");
  return [...text].reduce((value, char) => value * 256n + BigInt(char.charCodeAt(0)), 0n);
}

export function poseidon(values: bigint[]): bigint {
  return BigInt(hash.computePoseidonHashOnElements(values));
}

/**
 * What a leader hands an auditor to open one proven NAV's holdings commitment: the amount of each
 * token the vault held at that epoch, and the salt. The guardian builds and saves one per NAV.
 */
export type HoldingsDisclosure = {
  vault: string;
  epoch: string;
  holdings: { token: string; amount: string }[];
  salt: string;
};

export type GuardianNavResult = {
  epoch: bigint;
  nav: bigint;
  holdingsCommitment: bigint;
  transactions: Record<string, string>;
  disclosure: HoldingsDisclosure;
};

export const APPROVAL_TYPES = {
  StarknetDomain: [
    { name: "name", type: "shortstring" },
    { name: "version", type: "shortstring" },
    { name: "chainId", type: "shortstring" },
    { name: "revision", type: "shortstring" },
  ],
  VeilfundApproval: [
    { name: "vault", type: "ContractAddress" },
    { name: "actions", type: "felt" },
    { name: "expires", type: "u128" },
  ],
};

export function approvalTypedData(
  chainId: string,
  vault: bigint,
  actions: bigint,
  expires: bigint,
): TypedData {
  return {
    types: APPROVAL_TYPES,
    primaryType: "VeilfundApproval",
    domain: { name: "Veilfund", version: "1", chainId, revision: "1" },
    message: {
      vault: "0x" + vault.toString(16),
      actions: "0x" + actions.toString(16),
      expires: expires.toString(),
    },
  };
}

export function approvalHash(
  chainId: string,
  leader: bigint,
  vault: bigint,
  actions: bigint,
  expires: bigint,
) {
  return BigInt(
    typedData.getMessageHash(approvalTypedData(chainId, vault, actions, expires), "0x" + leader.toString(16)),
  );
}

export async function signApproval(
  account: AccountInterface,
  chainId: string,
  vault: bigint,
  actions: bigint,
  expires: bigint,
): Promise<bigint[]> {
  const data = approvalTypedData(chainId, vault, actions, expires);
  const signature = await account.signMessage(data);
  if (Array.isArray(signature)) return signature.map((value) => BigInt(value.toString()));
  if ("r" in signature && "s" in signature) {
    return [BigInt(signature.r.toString()), BigInt(signature.s.toString())];
  }
  return [];
}

export function navMessage(vault: bigint, epoch: bigint) {
  return poseidon([shortStringFelt("VF_NAV"), vault, epoch]);
}

/** What a leader signs, with an expiry, to let the guardian post this vault's NAVs on its own. */
export function autoNavMessage(vault: bigint) {
  return poseidon([shortStringFelt("VF_AUTO_NAV"), vault]);
}

/** What a leader signs to fetch one epoch's saved holdings disclosure from the guardian. */
export function disclosureMessage(vault: bigint, epoch: bigint) {
  return poseidon([shortStringFelt("VF_DISCLOSE"), vault, epoch]);
}

const U128 = 1n << 128n;

/** The commitment each NAV publishes to the vault's per-token holdings, as the reporter builds it. */
export function holdingsCommitment(holdings: { token: bigint; amount: bigint }[], salt: bigint): bigint {
  const data: bigint[] = [BigInt(holdings.length)];
  for (const h of holdings) data.push(h.token, h.amount % U128, h.amount / U128);
  data.push(salt);
  return poseidon(data);
}

/** Reads a disclosure file a leader shared, rejecting anything malformed. */
export function parseDisclosure(text: string): HoldingsDisclosure {
  const d = JSON.parse(text) as HoldingsDisclosure;
  if (typeof d?.vault !== "string" || typeof d.epoch !== "string" || typeof d.salt !== "string")
    throw new Error("This file is not a holdings disclosure.");
  if (!Array.isArray(d.holdings) || d.holdings.length === 0)
    throw new Error("The disclosure lists no holdings.");
  for (const h of d.holdings) {
    if (typeof h?.token !== "string" || typeof h.amount !== "string" || BigInt(h.amount) < 0n)
      throw new Error("The disclosure has a bad holding.");
  }
  BigInt(d.vault);
  BigInt(d.epoch);
  BigInt(d.salt);
  return d;
}

/** True when the disclosed amounts are exactly what the proven NAV committed to. */
export function verifyDisclosure(d: HoldingsDisclosure, onchainCommitment: bigint): boolean {
  const holdings = d.holdings.map((h) => ({ token: BigInt(h.token), amount: BigInt(h.amount) }));
  return holdingsCommitment(holdings, BigInt(d.salt)) === onchainCommitment;
}

/** Saves a disclosure as a JSON file in the browser. */
export function downloadDisclosure(d: HoldingsDisclosure) {
  const blob = new Blob([JSON.stringify(d, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `holdings-${d.vault.slice(0, 10)}-epoch-${d.epoch}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

const U32 = 2n ** 32n;

function u32(value: number): bigint {
  if (!Number.isInteger(value) || value < 0 || value >= Number(U32)) throw new Error("bad u32");
  return BigInt(value);
}

export function serializeRegisterActions(vault: bigint, random: bigint, salt: bigint): bigint[] {
  const actions = [0n, random, 1n, vault, u32(0), random, salt];
  return [BigInt(2), ...actions];
}

export function registerActionsHash(vault: bigint, random: bigint, salt: bigint): bigint {
  return BigInt(hash.computePoseidonHashOnElements(serializeRegisterActions(vault, random, salt)));
}

export function registerPoolCall(
  pool: bigint,
  vault: bigint,
  poolKey: bigint,
  random: bigint,
  salt: bigint,
  signature: bigint[],
): Call {
  const actions = serializeRegisterActions(vault, random, salt);
  return {
    contractAddress: toAddress(pool),
    entrypoint: "execute_client",
    calldata: [
      toAddress(vault),
      "0x" + poolKey.toString(16),
      ...actions.map((value) => "0x" + value.toString(16)),
      "0x" + BigInt(signature.length).toString(16),
      ...signature.map((value) => "0x" + value.toString(16)),
    ],
  };
}

export function poolPublicKey(poolKey: bigint): bigint {
  return BigInt(ec.starkCurve.getStarkKey("0x" + poolKey.toString(16)));
}

export async function guardianPost<T>(baseUrl: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body:
      body === undefined
        ? undefined
        : JSON.stringify(body, (_key, value) =>
            typeof value === "bigint" ? "0x" + value.toString(16) : value,
          ),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `Guardian returned ${response.status}`);
  return result;
}

export function randomFelt(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(31));
  return bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 1n);
}
