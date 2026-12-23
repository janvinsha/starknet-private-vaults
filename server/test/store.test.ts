import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig, redact, type Config } from "../src/config.js";
import { Strk20NoteSource } from "../src/notes.js";
import { JsonStore } from "../src/store.js";
import { serverGuards } from "./fixtures.js";

describe("JsonStore", () => {
  it("round-trips bigints and starts from the fallback", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pv-"));
    const store = new JsonStore(join(dir, "s.json"), { trades: [] as { at: number; value: bigint }[] });
    expect(await store.load()).toEqual({ trades: [] });
    await store.save({ trades: [{ at: 1, value: 10n ** 30n }] });
    expect(await store.load()).toEqual({ trades: [{ at: 1, value: 10n ** 30n }] });
    expect((await stat(join(dir, "s.json"))).mode & 0o777).toBe(0o600);
  });
});

describe("secrets", () => {
  it("never appear in logged config", () => {
    const config: Config = {
      rpcUrl: "http://x",
      chainId: "0x534e5f5345504f4c4941",
      factory: 0x1n,
      port: 1,
      dataDir: "d",
      guardianAddress: 0x2n,
      guardianPrivateKey: 0x123456789abcdefn,
      maxApprovalLife: 600n,
      maxAutoNavLife: 30n * 86_400n,
      autoNavCheckSeconds: 600,
      testPragma: 0n,
      testPricePairs: [],
      guards: serverGuards,
    };
    const text = JSON.stringify(redact(config));
    expect(text).not.toContain("123456789abcdef");
    expect(text).not.toContain("291234567890");
    expect(text).toContain("[redacted]");
  });

  it("the note source hides its key", () => {
    expect(JSON.stringify(new Strk20NoteSource(42n))).not.toContain("42");
  });

  it("does not keep a temp file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pv-"));
    const store = new JsonStore(join(dir, "s.json"), {});
    await store.save({ a: 1 });
    await expect(readFile(join(dir, `s.json.${process.pid}.tmp`))).rejects.toThrow();
  });
});

describe("data folder", () => {
  const base = { STARKNET_RPC_URL: "http://x", FACTORY_ADDRESS: "0x1", GUARDIAN_ADDRESS: "0x2", GUARDIAN_PRIVATE_KEY: "0x3" };
  it("uses a Railway volume when one is attached, so consents survive redeploys", () => {
    expect(loadConfig(base).dataDir).toBe("data");
    expect(loadConfig({ ...base, RAILWAY_VOLUME_MOUNT_PATH: "/data" }).dataDir).toBe("/data");
    expect(loadConfig({ ...base, RAILWAY_VOLUME_MOUNT_PATH: "/data", DATA_DIR: "/srv" }).dataDir).toBe("/srv");
  });

  it("lets a leader consent to automatic NAVs for up to a year by default", () => {
    expect(loadConfig(base).maxAutoNavLife).toBe(366n * 86_400n);
  });
});
