import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * A small JSON store with atomic writes: write a temp file, then rename over the old one,
 * so a crash never leaves half a file. Bigints are stored as decimal strings tagged "n".
 */
export class JsonStore<T> {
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
