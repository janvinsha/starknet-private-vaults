import {
  num,
  type Call,
  type ProviderInterface,
  type STRK20_ACTION,
  type STRK20_BALANCE_ENTRY,
} from "starknet";

import type { NetworkName } from "./config";

/**
 * Private deposits through the STRK20 privacy pool and the wallet's STRK20 API.
 *
 * A private deposit spends the depositor's private USDC notes into their shadow account for this
 * app, an address only their wallet can link to them, and deposits from it in the same proven
 * transaction. The vault sees the shadow account, never the person. Shares stay in the shadow
 * account; a withdrawal is requested from it and paid back to it, and the person can move the
 * USDC back into the pool afterwards.
 *
 * Shapes follow `STRK20_ACTION` in starknet.js 11.14 (`WalletAccountV6`). Wallets roll the API out
 * one by one, so every call is wrapped to give a clear message when the wallet lacks it.
 */

/** Live STRK20 contracts, from the STRK20 docs' contract address page (checked September 2026). */
export const STRK20_CONTRACTS: Record<NetworkName, { pool: string; shadowAnonymizer: string | null }> = {
  sepolia: {
    pool: "0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91",
    shadowAnonymizer: "0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147",
  },
  mainnet: {
    pool: "0x040337b1af3c663e86e333bab5a4b28da8d4652a15a69beee2b677776ffe812a",
    shadowAnonymizer: null,
  },
};

/** Scopes the depositor's shadow accounts to this app. At most 31 ASCII characters. */
export const APP_ID = "private-copy-vault";
/** One shadow account per person for this app. */
export const SHADOW_NONCE = 0n;

export interface Strk20Wallet {
  strk20Balances(tokens: string[], validUntil?: number): Promise<STRK20_BALANCE_ENTRY[]>;
  strk20InvokeTransaction(actions: STRK20_ACTION[]): Promise<{ transaction_hash: string }>;
  strk20ShadowAccountCommitment(dappName: string, nonce?: string): Promise<string>;
}

export function supportsStrk20(account: unknown): account is Strk20Wallet {
  const a = account as Partial<Record<keyof Strk20Wallet, unknown>> | null;
  return (
    !!a &&
    typeof a.strk20Balances === "function" &&
    typeof a.strk20InvokeTransaction === "function" &&
    typeof a.strk20ShadowAccountCommitment === "function"
  );
}

const sameAddress = (a: string, b: string) => BigInt(a) === BigInt(b);

/** Private balance of `token` the wallet can spend, read from its notes. */
export async function privateBalance(wallet: Strk20Wallet, token: string): Promise<bigint> {
  const entries = await wallet.strk20Balances([token]);
  const entry = entries.find((e) => sameAddress(e.token, token));
  return entry ? BigInt(entry.balance) : 0n;
}

/**
 * The depositor's shadow account for this app. The wallet gives the nonce-independent partial
 * commitment; the anonymizer resolves it to the account's address, deployed or not yet.
 */
export async function shadowAccount(
  wallet: Strk20Wallet,
  provider: ProviderInterface,
  anonymizer: string,
): Promise<{ address: string; deployed: boolean }> {
  const partial = await wallet.strk20ShadowAccountCommitment(APP_ID);
  const result = await provider.callContract({
    contractAddress: anonymizer,
    entrypoint: "get_shadow_accounts",
    calldata: [partial, num.toHex(SHADOW_NONCE), num.toHex(SHADOW_NONCE + 1n), "0x0"],
  });
  return parseShadowAccounts(result);
}

/** Reads `Span<ShadowAccountInfo>` with one entry: `[1, nonce, address, is_deployed]`. */
export function parseShadowAccounts(felts: string[]): { address: string; deployed: boolean } {
  if (felts.length < 4 || BigInt(felts[0]!) < 1n) throw new Error("No shadow account returned.");
  return { address: num.toHex64(felts[2]!), deployed: BigInt(felts[3]!) !== 0n };
}

function throughShadow(calls: Call[], collect: "all" | "diff" = "all"): STRK20_ACTION {
  return {
    type: "shadow_account_invoke",
    dapp_name: APP_ID,
    nonce: num.toHex(SHADOW_NONCE),
    calls,
    collect_policy: { type: collect },
  };
}

/**
 * One proven transaction: private USDC to the shadow account, then the vault deposit from it.
 * `depositCalls` gets the shadow account as the share receiver.
 */
export function privateDepositActions(
  token: string,
  amount: bigint,
  shadow: string,
  depositCalls: (receiver: string) => Call[],
): STRK20_ACTION[] {
  if (amount <= 0n) throw new Error("Enter an amount above zero.");
  return [
    { type: "withdraw", token, amount: num.toHex(amount), recipient: shadow },
    throughShadow(depositCalls(shadow)),
  ];
}

/** A withdrawal request sent from the shadow account, which holds the shares. */
export function shadowCallActions(calls: Call[]): STRK20_ACTION[] {
  if (calls.length === 0) throw new Error("Nothing to send.");
  return [throughShadow(calls)];
}

/**
 * Moves everything of `token` the shadow account holds back into a new private note for `owner`.
 * The shadow account needs one call to run, so it resets an allowance it gave the vault.
 */
export function reshieldActions(token: string, owner: string, vault: string): STRK20_ACTION[] {
  return [
    { type: "transfer", token, amount: "OPEN", recipient: owner },
    throughShadow([{ contractAddress: token, entrypoint: "approve", calldata: [vault, "0x0", "0x0"] }]),
  ];
}

/** Runs STRK20 actions in the wallet, with a plain message when the wallet cannot. */
export async function runStrk20(wallet: Strk20Wallet, actions: STRK20_ACTION[]): Promise<string> {
  try {
    const { transaction_hash } = await wallet.strk20InvokeTransaction(actions);
    return transaction_hash;
  } catch (cause) {
    const text = cause instanceof Error ? cause.message : String(cause);
    if (/NOT_REGISTERED/i.test(text)) {
      throw new Error("Register your wallet with the STRK20 pool first, then try again.");
    }
    if (/not supported|unknown method|method not found/i.test(text)) {
      throw new Error("This wallet does not support private STRK20 transactions yet.");
    }
    throw new Error(text || "The private transaction failed.");
  }
}

/** Registers the wallet's account with the pool. It must run alone in its request. */
export const registerActions = (): STRK20_ACTION[] => [{ type: "register" }];
