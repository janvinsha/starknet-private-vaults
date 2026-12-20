import { ec, hash, typedData, type AccountInterface, type Call, type TypedData } from "starknet";

import { toAddress } from "./felt";

export function shortStringFelt(text: string): bigint {
  if (text.length > 31 || !/^[\x00-\x7f]*$/.test(text)) throw new Error("bad short string");
  return [...text].reduce((value, char) => value * 256n + BigInt(char.charCodeAt(0)), 0n);
}

export function poseidon(values: bigint[]): bigint {
  return BigInt(hash.computePoseidonHashOnElements(values));
}

export type GuardianNavResult = {
  epoch: bigint;
  nav: bigint;
  holdingsCommitment: bigint;
  transactions: Record<string, string>;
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

export function approvalHash(chainId: string, leader: bigint, vault: bigint, actions: bigint, expires: bigint) {
  return BigInt(typedData.getMessageHash(approvalTypedData(chainId, vault, actions, expires), "0x" + leader.toString(16)));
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

const U32 = 2n ** 32n;

function u32(value: number): bigint {
  if (!Number.isInteger(value) || value < 0 || value >= Number(U32)) throw new Error("bad u32");
  return BigInt(value);
}

export function serializeRegisterActions(vault: bigint, random: bigint, salt: bigint): bigint[] {
  const actions = [
    0n,
    random,
    1n,
    vault,
    u32(0),
    random,
    salt,
  ];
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
    body: body === undefined ? undefined : JSON.stringify(body, (_key, value) =>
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
