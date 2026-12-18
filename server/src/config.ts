import type { ServerGuards } from "./types.js";

/**
 * The hosted guardian's settings, all from the environment. One service serves every vault the
 * factory creates, so no vault address is configured. On Railway these are service variables.
 */
export interface Config {
  rpcUrl: string;
  chainId: string;
  /** The factory whose vaults this guardian serves. */
  factory: bigint;
  port: number;
  dataDir: string;
  guardianAddress: bigint;
  guardianPrivateKey: bigint;
  maxApprovalLife: bigint;
  guards: ServerGuards;
}

const SECRET_KEYS = new Set(["guardianPrivateKey"]);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`missing ${name}`);
    return value;
  };
  return {
    rpcUrl: need("STARKNET_RPC_URL"),
    chainId: env.CHAIN_ID ?? "SN_SEPOLIA",
    factory: BigInt(need("FACTORY_ADDRESS")),
    port: Number(env.PORT ?? 8787),
    dataDir: env.DATA_DIR ?? "data",
    guardianAddress: BigInt(need("GUARDIAN_ADDRESS")),
    guardianPrivateKey: BigInt(need("GUARDIAN_PRIVATE_KEY")),
    maxApprovalLife: BigInt(env.MAX_APPROVAL_LIFE_SECONDS ?? 600),
    guards: {
      maxTradeNavBps: Number(env.MAX_TRADE_NAV_BPS ?? 1_000),
      maxDailyTurnoverBps: Number(env.MAX_DAILY_TURNOVER_BPS ?? 5_000),
      maxPositionBps: Number(env.MAX_POSITION_BPS ?? 6_000),
      maxSlippageBps: Number(env.MAX_SLIPPAGE_BPS ?? 100),
      tradeCooldown: Number(env.TRADE_COOLDOWN_SECONDS ?? 300),
    },
  };
}

/** The config with every secret replaced, safe to log. */
export function redact(config: Config): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(config).map(([k, v]) => [
      k,
      SECRET_KEYS.has(k)
        ? "[redacted]"
        : typeof v === "bigint"
          ? "0x" + v.toString(16)
          : Array.isArray(v)
            ? v.map((x) => (typeof x === "bigint" ? "0x" + x.toString(16) : x))
            : v,
    ]),
  );
}
