import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Where the guardian keeps a piece of state it must not lose: leader consents, disclosures, trades. */
export interface Store<T> {
  load(): Promise<T>;
  save(value: T): Promise<void>;
}

/** Opens the store with this name, starting from `fallback` when nothing is saved yet. */
export type StoreFactory = <T>(name: string, fallback: T) => Store<T>;

/**
 * A small JSON store with atomic writes: write a temp file, then rename over the old one,
 * so a crash never leaves half a file. Bigints are stored as decimal strings tagged "n".
 */
export class JsonStore<T> implements Store<T> {
  constructor(
    private readonly path: string,
    private readonly fallback: T,
  ) {}

  async load(): Promise<T> {
    try {
      return JSON.parse(await readFile(this.path, "utf8"), revive) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return this.fallback;
      throw error;
    }
  }

  async save(value: T): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(value, replace, 2), { mode: 0o600 });
    await rename(tmp, this.path);
  }
}

function replace(_key: string, value: unknown) {
  return typeof value === "bigint" ? { n: value.toString() } : value;
}

function revive(_key: string, value: unknown) {
  if (value && typeof value === "object" && "n" in value && Object.keys(value).length === 1) {
    return BigInt((value as { n: string }).n);
  }
  return value;
}

/** File stores in one folder, one `<name>.json` each. */
export const fileStores =
  (dir: string): StoreFactory =>
  <T>(name: string, fallback: T) =>
    new JsonStore<T>(join(dir, `${name}.json`), fallback);

/** The two calls a Mongo collection needs to serve as a store, so tests can pass a stand-in. */
export interface StoreCollection {
  findOne(filter: { _id: string }): Promise<{ json?: unknown } | null>;
  replaceOne(filter: { _id: string }, doc: { _id: string; json: string; updatedAt: Date }, options: { upsert: boolean }): Promise<unknown>;
}

/**
 * One MongoDB document per store, keyed by its name. The value is kept as the same JSON text the
 * file store writes, so bigints survive exactly and both stores read each other's data.
 */
export class MongoStore<T> implements Store<T> {
  constructor(
    private readonly collection: StoreCollection,
    private readonly name: string,
    private readonly fallback: T,
  ) {}

  async load(): Promise<T> {
    const doc = await this.collection.findOne({ _id: this.name });
    if (!doc || typeof doc.json !== "string") return this.fallback;
    return JSON.parse(doc.json, revive) as T;
  }

  async save(value: T): Promise<void> {
    const json = JSON.stringify(value, replace);
    await this.collection.replaceOne({ _id: this.name }, { _id: this.name, json, updatedAt: new Date() }, { upsert: true });
  }
}

/** Mongo stores in one collection. */
export const mongoStores =
  (collection: StoreCollection): StoreFactory =>
  <T>(name: string, fallback: T) =>
    new MongoStore<T>(collection, name, fallback);
