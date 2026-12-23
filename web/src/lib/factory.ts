import { ec, encode, hash, num, type Call, type ProviderInterface } from "starknet";

import { FeltReader, encodeShortString, encodeText, toAddress, u256 } from "./felt";
import type { FeeConfig, Guards } from "./vault";

/** Reads and call-building for the VaultFactory, matching `src/interfaces/factory.cairo`. */

/** Limits from `src/constants.cairo`. The factory checks the same ones before it deploys. */
export const LIMITS = {
  maxEntryFeeBps: 500,
  maxExitFeeBps: 500,
  maxManagementFeeBps: 500,
  maxNavAge: 604_800n,
  maxLossStopBps: 5_000,
  maxPayoutToleranceBps: 100,
  maxEscapeDelay: 1_209_600n,
  maxEscapeUnshieldWindow: 604_800n,
  maxTradeBps: 10_000,
  maxSlippageBps: 1_000,
  maxTrackedTokens: 8,
} as const;

export type TokenFeed = { token: string; pairId: bigint };

export type CreateVaultParams = {
  name: string;
  symbol: string;
  asset: string;
  /** Other tokens the vault may trade into, from the factory's list. */
  tokens: string[];
  nullifierKeyHash: bigint;
  fees: FeeConfig;
  guards: Guards;
  salt: bigint;
};

const NULLIFIER_KEY_TAG = encodeShortString("PV_NK");

/** `nav_hash::nullifier_key_hash`: what the vault stores of its pool key. */
export const nullifierKeyHash = (key: bigint): bigint =>
  BigInt(hash.computePoseidonHashOnElements([NULLIFIER_KEY_TAG, key]));

/** A fresh pool key for a new vault: a random STARK private key, made in this browser. */
export function newPoolKey(): bigint {
  return BigInt(encode.addHexPrefix(encode.buf2hex(ec.starkCurve.utils.randomPrivateKey())));
}

/** Everything wrong with these parameters, in the order a person fills the form. */
export function createProblems(
  params: CreateVaultParams,
  leader: string | null,
  allowed: TokenFeed[],
): string[] {
  const problems: string[] = [];
  const { fees, guards } = params;
  if (!params.name.trim()) problems.push("Give the vault a name.");
  if (!params.symbol.trim()) problems.push("Give the shares a symbol.");
  const allowedSet = new Set(allowed.map((t) => BigInt(t.token)));
  if (!allowedSet.has(BigInt(params.asset || "0")))
    problems.push("Pick a base asset from the factory's list.");
  const extras = params.tokens.map((t) => BigInt(t));
  if (extras.some((t) => !allowedSet.has(t)))
    problems.push("Every traded token must be on the factory's list.");
  if (extras.some((t) => t === BigInt(params.asset || "0")) || new Set(extras).size !== extras.length) {
    problems.push("List each traded token once, without the base asset.");
  }
  if (extras.length + 1 > LIMITS.maxTrackedTokens)
    problems.push(`A vault holds at most ${LIMITS.maxTrackedTokens} tokens.`);
  if (params.nullifierKeyHash === 0n) problems.push("Make the vault's pool key.");
  if (fees.entryFeeBps > LIMITS.maxEntryFeeBps) problems.push("The entry fee can be at most 5%.");
  if (fees.exitFeeBps > LIMITS.maxExitFeeBps) problems.push("The exit fee can be at most 5%.");
  if (fees.managementFeeBps > LIMITS.maxManagementFeeBps)
    problems.push("The management fee can be at most 5% a year.");
  if (guards.maxNavAge === 0n || guards.maxNavAge > LIMITS.maxNavAge)
    problems.push("NAV must be refreshed at least weekly.");
  if (guards.minEpochInterval > guards.maxNavAge)
    problems.push("The minimum time between NAV epochs must be under the NAV age limit.");
  if (guards.lossStopBps > LIMITS.maxLossStopBps) problems.push("The loss stop can be at most 50%.");
  if (guards.minLeaderStakeBps > 10_000) problems.push("The leader stake can be at most 100%.");
  if (guards.payoutToleranceBps > LIMITS.maxPayoutToleranceBps)
    problems.push("The payout tolerance can be at most 1%.");
  if (guards.escapeDelay === 0n || guards.escapeDelay > LIMITS.maxEscapeDelay)
    problems.push("The escape delay must be between a second and 14 days.");
  if (guards.escapeUnshieldWindow > LIMITS.maxEscapeUnshieldWindow)
    problems.push("The unshield window can be at most 7 days.");
  if (guards.maxTradeBps > LIMITS.maxTradeBps) problems.push("One trade can sell at most 100% of the vault.");
  if (guards.maxSlippageBps === 0 || guards.maxSlippageBps > LIMITS.maxSlippageBps)
    problems.push("Slippage must be between 0.01% and 10%.");
  return problems;
}

export function serializeGuards(g: Guards): string[] {
  return [
    num.toHex(g.maxNavAge),
    num.toHex(g.minEpochInterval),
    num.toHex(g.lossStopBps),
    num.toHex(g.minLeaderStakeBps),
    num.toHex(g.payoutToleranceBps),
    ...u256(g.vaultDepositCap),
    ...u256(g.depositorCap),
    num.toHex(g.escapeDelay),
    num.toHex(g.escapeUnshieldWindow),
    num.toHex(g.maxTradeBps),
    num.toHex(g.maxSlippageBps),
  ];
}

/** `CreateVaultParams` in Cairo Serde order. */
export function serializeCreateParams(p: CreateVaultParams): string[] {
  return [
    ...encodeText(p.name.trim()),
    ...encodeText(p.symbol.trim()),
    toAddress(p.asset),
    num.toHex(p.tokens.length),
    ...p.tokens.map((t) => toAddress(t)),
    num.toHex(p.nullifierKeyHash),
    num.toHex(p.fees.entryFeeBps),
    num.toHex(p.fees.exitFeeBps),
    num.toHex(p.fees.managementFeeBps),
    ...serializeGuards(p.guards),
    num.toHex(p.salt),
  ];
}

const PAGE = 100;

export class FactoryClient {
  readonly address: string;

  constructor(
    address: string,
    private readonly provider: ProviderInterface,
  ) {
    this.address = toAddress(address);
  }

  private async call(entrypoint: string, calldata: string[] = []): Promise<FeltReader> {
    return new FeltReader(
      await this.provider.callContract({ contractAddress: this.address, entrypoint, calldata }),
    );
  }

  /** Every vault the factory has created, oldest first. */
  async allVaults(): Promise<string[]> {
    const count = Number((await this.call("vault_count")).felt());
    const pages: Promise<string[]>[] = [];
    for (let from = 0; from < count; from += PAGE) {
      const n = Math.min(PAGE, count - from);
      pages.push(this.call("vaults", [num.toHex(from), num.toHex(n)]).then((r) => r.array((x) => x.hex())));
    }
    return (await Promise.all(pages)).flat();
  }

  async vaultsOf(leader: string): Promise<string[]> {
    return (await this.call("vaults_of", [leader])).array((x) => x.hex());
  }

  async isVault(address: string): Promise<boolean> {
    return (await this.call("is_vault", [address])).bool();
  }

  /** The guardian the factory names for every vault it creates. */
  async guardian(): Promise<string> {
    return (await this.call("guardian")).hex();
  }

  /** The NAV verifier, or zero when every NAV needs a STARK proof. */
  async navVerifier(): Promise<string> {
    return (await this.call("nav_verifier")).hex();
  }

  async allowedTokens(): Promise<TokenFeed[]> {
    return (await this.call("allowed_tokens")).array((r) => ({ token: r.hex(), pairId: r.felt() }));
  }

  /** `(pool, anonymizer, trade_guard, nav_reporter)`. */
  async infrastructure(): Promise<{
    pool: string;
    anonymizer: string;
    tradeGuard: string;
    navReporter: string;
  }> {
    const r = await this.call("infrastructure");
    return { pool: r.hex(), anonymizer: r.hex(), tradeGuard: r.hex(), navReporter: r.hex() };
  }

  createVaultCall(params: CreateVaultParams): Call {
    return {
      contractAddress: this.address,
      entrypoint: "create_vault",
      calldata: serializeCreateParams(params),
    };
  }
}
