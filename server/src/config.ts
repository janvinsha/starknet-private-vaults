import type { ServerGuards } from "./types.js";

export interface Config {
  rpcUrl: string;
  vault: string;
  vaultAccount: string;
  anonymizer: string;
  port: number;
  dataDir: string;
  guardianPrivateKey: bigint;
  viewingKey: bigint;
  guards: ServerGuards;
}

const SECRET_KEYS = new Set(["guardianPrivateKey", "viewingKey"]);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`missing ${name}`);
    return value;
  };
  return {
    rpcUrl: need("STARKNET_RPC_URL"),
    vault: need("VAULT_ADDRESS"),
    vaultAccount: need("VAULT_ACCOUNT_ADDRESS"),
    anonymizer: need("ANONYMIZER_ADDRESS"),
    port: Number(env.PORT ?? 8787),
    dataDir: env.DATA_DIR ?? "data",
    guardianPrivateKey: BigInt(need("GUARDIAN_PRIVATE_KEY")),
    viewingKey: BigInt(need("VAULT_VIEWING_KEY")),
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
      SECRET_KEYS.has(k) ? "[redacted]" : typeof v === "bigint" ? v.toString() : v,
    ]),
  );
}
