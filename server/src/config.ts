import { shortStringFelt } from "./nav.js";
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
  /** MongoDB connection string; when set, saved state lives there instead of in `dataDir`. */
  mongoUri?: string;
  /** Database name; the one in the connection string, else "veilfund". */
  mongoDb?: string;
  guardianAddress: bigint;
  guardianPrivateKey: bigint;
  maxApprovalLife: bigint;
  /** Longest a leader's automatic NAV consent may last. */
  maxAutoNavLife: bigint;
  /** How often the guardian checks vaults with automatic NAVs on. */
  autoNavCheckSeconds: number;
  /** DEMO: the test price feed the guardian keeps fresh, and its pairs. */
  testPragma: bigint;
  testPricePairs: bigint[];
  guards: ServerGuards;
}

const SECRET_KEYS = new Set(["guardianPrivateKey", "mongoUri"]);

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
    // On Railway, a volume attached to the service keeps the consents and disclosures through redeploys.
    dataDir: env.DATA_DIR ?? env.RAILWAY_VOLUME_MOUNT_PATH ?? "data",
    // With MONGODB_URI set, consents, disclosures and trade history live in MongoDB and survive redeploys.
    mongoUri: env.MONGODB_URI?.trim() || undefined,
    mongoDb: env.MONGODB_DB?.trim() || undefined,
    guardianAddress: BigInt(need("GUARDIAN_ADDRESS")),
    guardianPrivateKey: BigInt(need("GUARDIAN_PRIVATE_KEY")),
    maxApprovalLife: BigInt(env.MAX_APPROVAL_LIFE_SECONDS ?? 600),
    // A leader may consent to automatic NAVs for up to a year.
    maxAutoNavLife: BigInt(env.AUTO_NAV_MAX_LIFE_SECONDS ?? 366 * 86_400),
    autoNavCheckSeconds: Number(env.AUTO_NAV_CHECK_SECONDS ?? 600),
    // The v6 test feed the v7 demo factory's vaults read; TEST_PRAGMA=0 turns refreshing off.
    testPragma: BigInt(env.TEST_PRAGMA ?? "0x6ac60d4321f88a1c1a58b6d7ad82fe2368b1d9a0459ac8eada0a81bce1f3be6"),
    testPricePairs: (env.TEST_PRICE_PAIRS ?? "USDC/USD,ETH/USD,STRK/USD").split(",").map((p) => shortStringFelt(p.trim())),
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
      SECRET_KEYS.has(k) && v !== undefined
        ? "[redacted]"
        : typeof v === "bigint"
          ? "0x" + v.toString(16)
          : Array.isArray(v)
            ? v.map((x) => (typeof x === "bigint" ? "0x" + x.toString(16) : x))
            : v,
    ]),
  );
}

/** The database to use: MONGODB_DB, else the one named in the connection string, else "veilfund". */
export function mongoDbName(config: Pick<Config, "mongoUri" | "mongoDb">): string {
  if (config.mongoDb) return config.mongoDb;
  const path = config.mongoUri?.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^/?]+)/)?.[1];
  return path ? decodeURIComponent(path) : "veilfund";
}
