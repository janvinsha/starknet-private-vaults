import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { redact, type Config } from "../src/config.js";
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
      vault: "0x1",
      vaultAccount: "0x2",
      anonymizer: "0x3",
      port: 1,
      dataDir: "d",
      guardianPrivateKey: 123456789n,
      viewingKey: 987654321n,
      guards: serverGuards,
    };
    const text = JSON.stringify(redact(config));
    expect(text).not.toContain("123456789");
    expect(text).not.toContain("987654321");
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
