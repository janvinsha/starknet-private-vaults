import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Finds the key for the local test account. Read on the dev server only; it never goes to the
 * browser. Two ways to set it, in `.env.local`:
 *
 * - `SNCAST_ACCOUNT=<name>`: an account from Starknet Foundry's accounts file
 *   (`~/.starknet_accounts/starknet_open_zeppelin_accounts.json`, or `SNCAST_ACCOUNTS_FILE`).
 * - `TEST_ACCOUNT_ADDRESS` and `TEST_ACCOUNT_PRIVATE_KEY`.
 */

export type TestAccountSecret = { address: string; privateKey: string };
export type SecretResult = { ok: true; secret: TestAccountSecret } | { ok: false; reason: string };

type Env = Record<string, string | undefined>;

const HEX = /^0x[0-9a-fA-F]{1,64}$/;

type SncastEntry = { address?: string; private_key?: string };

export function findSncastAccount(file: unknown, name: string): TestAccountSecret | null {
  if (!file || typeof file !== "object") return null;
  const networks = Object.entries(file as Record<string, Record<string, SncastEntry> | undefined>);
  // Prefer an entry under a Sepolia network, then any network.
  const ordered = [
    ...networks.filter(([net]) => /sepolia/i.test(net)),
    ...networks.filter(([net]) => !/sepolia/i.test(net)),
  ];
  for (const [, accounts] of ordered) {
    const entry = accounts?.[name];
    if (entry?.address && entry.private_key && HEX.test(entry.address) && HEX.test(entry.private_key)) {
      return { address: entry.address, privateKey: entry.private_key };
    }
  }
  return null;
}

export function loadTestAccountSecret(
  env: Env = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): SecretResult {
  if (env.NODE_ENV === "production") {
    return { ok: false, reason: "The test account only runs on the local dev server." };
  }

  const address = env.TEST_ACCOUNT_ADDRESS?.trim();
  const privateKey = env.TEST_ACCOUNT_PRIVATE_KEY?.trim();
  if (address && privateKey) {
    if (!HEX.test(address) || !HEX.test(privateKey)) {
      return { ok: false, reason: "TEST_ACCOUNT_ADDRESS and TEST_ACCOUNT_PRIVATE_KEY must be 0x hex." };
    }
    return { ok: true, secret: { address, privateKey } };
  }

  const name = env.SNCAST_ACCOUNT?.trim();
  if (!name) return { ok: false, reason: "No test account set. See the README." };
  const path =
    env.SNCAST_ACCOUNTS_FILE?.trim() ||
    join(env.HOME || homedir(), ".starknet_accounts", "starknet_open_zeppelin_accounts.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFile(path));
  } catch {
    return { ok: false, reason: `Could not read the sncast accounts file at ${path}.` };
  }
  const secret = findSncastAccount(parsed, name);
  return secret ? { ok: true, secret } : { ok: false, reason: `No sncast account named ${name} in ${path}.` };
}
