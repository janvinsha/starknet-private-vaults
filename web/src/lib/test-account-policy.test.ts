import { describe, expect, it } from "vitest";

import { DEPLOYMENT } from "@/lib/deployment";
import { checkCalls, isSameOrigin } from "@/lib/test-account-policy";

const SIGNER = "0x0abc";
const { vault, usdc, pool, registry } = DEPLOYMENT.contracts;
const call = (contractAddress: string, entrypoint: string, calldata: string[] = []) => ({
  contractAddress,
  entrypoint,
  calldata,
});

describe("checkCalls", () => {
  it("accepts the app's deposit, withdrawal and checkpoint calls", () => {
    const result = checkCalls(
      {
        calls: [
          call(usdc, "approve", [vault, "0x64", "0x0"]),
          call(vault, "deposit", ["0x64", "0x0", SIGNER, "0x0", "0x0"]),
          call(usdc, "mint", [SIGNER, "0x64", "0x0"]),
          call(pool, "add_root", ["0x1"]),
          call(registry, "register_fact", ["0x2"]),
          call(vault, "fulfill_withdrawal", ["0x0", "0x1", usdc, "0x1", "0x0"]),
        ],
      },
      SIGNER,
    );
    expect(result.ok).toBe(true);
  });

  it("refuses contracts outside the deployment", () => {
    expect(checkCalls({ calls: [call("0x1234", "transfer", ["0x1", "0x1", "0x0"])] }, SIGNER).ok).toBe(false);
  });

  it("refuses entrypoints the app does not use", () => {
    expect(checkCalls({ calls: [call(usdc, "transfer", [SIGNER, "0x1", "0x0"])] }, SIGNER).ok).toBe(false);
    expect(checkCalls({ calls: [call(vault, "propose_change", [])] }, SIGNER).ok).toBe(false);
  });

  it("only approves the vault and only mints to the signer", () => {
    expect(checkCalls({ calls: [call(usdc, "approve", ["0x99", "0x1", "0x0"])] }, SIGNER).ok).toBe(false);
    expect(checkCalls({ calls: [call(usdc, "mint", ["0x99", "0x1", "0x0"])] }, SIGNER).ok).toBe(false);
  });

  it("refuses test-pool calls when the deployment is not a test one", () => {
    const real = { ...DEPLOYMENT, mocks: false };
    expect(checkCalls({ calls: [call(pool, "add_root", ["0x1"])] }, SIGNER, real).ok).toBe(false);
  });

  it("refuses malformed bodies", () => {
    expect(checkCalls(null, SIGNER).ok).toBe(false);
    expect(checkCalls({ calls: [] }, SIGNER).ok).toBe(false);
    expect(checkCalls({ calls: [call(vault, "snapshot", ["not a felt"])] }, SIGNER).ok).toBe(false);
  });
});

describe("isSameOrigin", () => {
  const headers = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

  it("allows the app itself", () => {
    expect(isSameOrigin(headers({ origin: "http://localhost:3000", host: "localhost:3000" }))).toBe(true);
  });

  it("blocks other sites and requests without an origin", () => {
    expect(isSameOrigin(headers({ origin: "https://evil.example", host: "localhost:3000" }))).toBe(false);
    expect(isSameOrigin(headers({ host: "localhost:3000" }))).toBe(false);
    expect(
      isSameOrigin(
        headers({ origin: "http://localhost:3000", host: "localhost:3000", "sec-fetch-site": "cross-site" }),
      ),
    ).toBe(false);
  });
});
