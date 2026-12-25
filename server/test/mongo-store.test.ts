import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig, mongoDbName, redact } from "../src/config.js";
import { fileStores, MongoStore, mongoStores, type StoreCollection } from "../src/store.js";

/** An in-memory stand-in for a MongoDB collection, with the same upsert behaviour. */
function fakeCollection() {
  const docs = new Map<string, { _id: string; json: string; updatedAt: Date }>();
  const collection: StoreCollection = {
    async findOne(filter) {
      return docs.get(filter._id) ?? null;
    },
    async replaceOne(filter, doc, options) {
      if (!docs.has(filter._id) && !options.upsert) return { matchedCount: 0 };
      docs.set(filter._id, structuredClone(doc));
      return { matchedCount: 1 };
    },
  };
  return { collection, docs };
}

describe("MongoStore", () => {
  it("round-trips bigints and starts from the fallback", async () => {
    const { collection } = fakeCollection();
    const store = new MongoStore(collection, "auto-nav", { vaults: {} as Record<string, { poolKey: bigint; until: bigint }> });
    expect(await store.load()).toEqual({ vaults: {} });
    const value = { vaults: { "0xa017": { poolKey: 2n ** 250n + 7n, until: 1_800_000_000n } } };
    await store.save(value);
    expect(await store.load()).toEqual(value);
  });

  it("keeps each named store in its own document", async () => {
    const { collection, docs } = fakeCollection();
    const stores = mongoStores(collection);
    await stores("auto-nav", {}).save({ a: 1n });
    await stores("disclosures", {}).save({ b: 2n });
    expect([...docs.keys()].sort()).toEqual(["auto-nav", "disclosures"]);
    expect(await stores("auto-nav", {}).load()).toEqual({ a: 1n });
  });

  it("writes the same JSON as the file store, so either reads the other's data", async () => {
    const { collection, docs } = fakeCollection();
    const dir = await mkdtemp(join(tmpdir(), "pv-"));
    const value = { trades: [{ at: 5, value: 10n ** 30n }] };
    await mongoStores(collection)("trades-0x1", value).save(value);
    await fileStores(dir)("trades-0x1", value).save(value);
    expect(JSON.parse(docs.get("trades-0x1")!.json)).toEqual({ trades: [{ at: 5, value: { n: (10n ** 30n).toString() } }] });
  });
});

describe("MongoDB settings", () => {
  const base = { STARKNET_RPC_URL: "http://x", FACTORY_ADDRESS: "0x1", GUARDIAN_ADDRESS: "0x2", GUARDIAN_PRIVATE_KEY: "0x3" };

  it("reads MONGODB_URI and keeps it out of the logs", () => {
    const uri = "mongodb+srv://guardian:s3cretpass@cluster0.example.net/veil?retryWrites=true";
    const config = loadConfig({ ...base, MONGODB_URI: uri });
    expect(config.mongoUri).toBe(uri);
    expect(JSON.stringify(redact(config))).not.toContain("s3cretpass");
    expect(loadConfig(base).mongoUri).toBeUndefined();
  });

  it("picks the database name", () => {
    expect(mongoDbName({ mongoUri: "mongodb+srv://u:p@c.example.net/veil?retryWrites=true" })).toBe("veil");
    expect(mongoDbName({ mongoUri: "mongodb+srv://u:p@c.example.net/?retryWrites=true" })).toBe("veilfund");
    expect(mongoDbName({ mongoUri: "mongodb://u:p@h1:27017,h2:27017" })).toBe("veilfund");
    expect(mongoDbName({ mongoUri: "mongodb://h/x", mongoDb: "other" })).toBe("other");
  });
});
