import type { Call } from "starknet";

/**
 * Private deposits through the STRK20 Wallet API.
 *
 * A private deposit takes the depositor's USDC out of their privacy-pool notes into a shadow
 * account, an address only their wallet can link to them, and deposits from there. The vault
 * sees the shadow account, never the person. Shares stay in the shadow account; withdrawals
 * are paid back to it and can go straight back into the pool.
 *
 * The Wallet API is new in starknet.js and wallets roll it out one by one. This file talks to
 * it through the small interface below and checks the connected wallet supports it, so a
 * wallet without it gets a clear message instead of a failed transaction. The action shapes
 * follow the STRK20 docs as read in December 2026; confirm them against the installed
 * starknet.js types before release.
 */

export type Strk20Action =
  | { type: "withdraw"; token: string; amount: bigint; recipient: string }
  | { type: "deposit"; token: string; amount: bigint };

export interface Strk20Wallet {
  strk20Balances(tokens: string[]): Promise<Record<string, bigint | string>>;
  strk20ShadowAccountCommitment(appId: string): Promise<string>;
  strk20PrepareInvoke(actions: Strk20Action[], execute: boolean): Promise<{ transaction_hash: string }>;
  execute(calls: Call[]): Promise<{ transaction_hash: string }>;
}

export const APP_ID = "private-copy-vault";

export function supportsStrk20(account: unknown): account is Strk20Wallet {
  const a = account as Partial<Record<keyof Strk20Wallet, unknown>> | null;
  return (
    !!a &&
    typeof a.strk20Balances === "function" &&
    typeof a.strk20ShadowAccountCommitment === "function" &&
    typeof a.strk20PrepareInvoke === "function"
  );
}

/** Private USDC the wallet can spend, read from its notes. */
export async function privateBalance(wallet: Strk20Wallet, token: string): Promise<bigint> {
  const balances = await wallet.strk20Balances([token]);
  const value = balances[token] ?? balances[token.toLowerCase()] ?? 0n;
  return BigInt(value);
}

/** The withdraw step: notes to the shadow account. */
export function unshieldToShadow(token: string, amount: bigint, shadow: string): Strk20Action[] {
  if (amount <= 0n) throw new Error("Enter an amount above zero.");
  return [{ type: "withdraw", token, amount, recipient: shadow }];
}

/** The re-shield step after a withdrawal is paid: shadow account balance back into notes. */
export function shieldFromShadow(token: string, amount: bigint): Strk20Action[] {
  if (amount <= 0n) throw new Error("Nothing to move back into the pool.");
  return [{ type: "deposit", token, amount }];
}

/**
 * Runs a private deposit in two transactions: unshield into the shadow account, then approve
 * and deposit from it. Returns both hashes.
 */
export async function privateDeposit(
  wallet: Strk20Wallet,
  token: string,
  amount: bigint,
  buildDepositCalls: (receiver: string) => Call[],
): Promise<{ shadow: string; unshield: string; deposit: string }> {
  const shadow = await wallet.strk20ShadowAccountCommitment(APP_ID);
  const unshield = await wallet.strk20PrepareInvoke(unshieldToShadow(token, amount, shadow), true);
  const deposit = await wallet.execute(buildDepositCalls(shadow));
  return { shadow, unshield: unshield.transaction_hash, deposit: deposit.transaction_hash };
}
