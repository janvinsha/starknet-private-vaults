import type { ServerGuards } from "./types.js";

export interface Config {
  rpcUrl: string;
  chainId: string;
  vault: bigint;
  anonymizer: bigint;
  tradeGuard: bigint;
  routers: bigint[];
  port: number;
  dataDir: string;
  guardianAddress: bigint;
  guardianPrivateKey: bigint;
  /** Bearer token the leader's app sends; the API refuses requests without it. */
  apiToken: string;
  maxApprovalLife: bigint;
  guards: ServerGuards;
}

const SECRET_KEYS = new Set(["guardianPrivateKey", "apiToken"]);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`missing ${name}`);
    return value;
  };
  const apiToken = need("API_TOKEN");
  if (apiToken.length < 32) throw new Error("API_TOKEN must be at least 32 characters");
  return {
    rpcUrl: need("STARKNET_RPC_URL"),
    chainId: env.CHAIN_ID ?? "SN_SEPOLIA",
    vault: BigInt(need("VAULT_ADDRESS")),
    anonymizer: BigInt(need("ANONYMIZER_ADDRESS")),
    tradeGuard: BigInt(need("TRADE_GUARD_ADDRESS")),
    routers: need("ROUTER_ADDRESSES").split(",").map((r) => BigInt(r.trim())),
    port: Number(env.PORT ?? 8787),
    dataDir: env.DATA_DIR ?? "data",
    guardianAddress: BigInt(need("GUARDIAN_ADDRESS")),
    guardianPrivateKey: BigInt(need("GUARDIAN_PRIVATE_KEY")),
    apiToken,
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
