import { describe, expect, it } from "vitest";

import { loadTestAccountSecret } from "@/lib/server/test-account-secret";

const accounts = JSON.stringify({
  "alpha-mainnet": { deployer: { address: "0x1", private_key: "0x2" } },
  "alpha-sepolia": { deployer: { address: "0xa", private_key: "0xb" } },
});

describe("loadTestAccountSecret", () => {
  it("reads a named sncast account, preferring Sepolia", () => {
    const result = loadTestAccountSecret({ SNCAST_ACCOUNT: "deployer", HOME: "/home/x" }, (path) => {
      expect(path).toBe("/home/x/.starknet_accounts/starknet_open_zeppelin_accounts.json");
      return accounts;
    });
    expect(result).toEqual({ ok: true, secret: { address: "0xa", privateKey: "0xb" } });
  });

  it("takes an address and key from the environment", () => {
    expect(loadTestAccountSecret({ TEST_ACCOUNT_ADDRESS: "0xa", TEST_ACCOUNT_PRIVATE_KEY: "0xb" })).toEqual({
      ok: true,
      secret: { address: "0xa", privateKey: "0xb" },
    });
  });

  it("is off in production and when nothing is set", () => {
    expect(loadTestAccountSecret({ NODE_ENV: "production", SNCAST_ACCOUNT: "deployer" }).ok).toBe(false);
    expect(loadTestAccountSecret({}).ok).toBe(false);
  });

  it("explains a missing account", () => {
    const result = loadTestAccountSecret({ SNCAST_ACCOUNT: "nobody", HOME: "/h" }, () => accounts);
    expect(result.ok).toBe(false);
  });
});
