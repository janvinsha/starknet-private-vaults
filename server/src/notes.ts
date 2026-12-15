import type { Address } from "./types.js";

/** A note the vault account owns, as the viewing key reveals it. */
export interface OwnedNote {
  token: Address;
  amount: bigint;
  salt: bigint;
  leafIndex: bigint;
  /** Sibling hashes from leaf to root. */
  path: bigint[];
  nullifier: bigint;
}

/**
 * Reads the vault account's notes. The viewing key never leaves the implementation.
 */
export interface NoteSource {
  /** Unspent notes at the pool's current roots. */
  notes(): Promise<{ noteRoot: bigint; nullifierRoot: bigint; notes: OwnedNote[] }>;
}

/** In-memory notes for tests and local demos. */
export class MemoryNoteSource implements NoteSource {
  constructor(
    private readonly state: { noteRoot: bigint; nullifierRoot: bigint; notes: OwnedNote[] },
  ) {}

  async notes() {
    return this.state;
  }
}

/**
 * Stand-in for the STRK20 Privacy SDK's note discovery. The SDK's discovery API is not
 * public yet; once it is, this class decrypts the vault account's notes with the viewing key
 * and fetches their Merkle paths from the pool's indexer. Until then it refuses to run, so
 * nothing silently reports an empty vault.
 */
export class Strk20NoteSource implements NoteSource {
  constructor(private readonly viewingKey: bigint) {
    if (viewingKey === 0n) throw new Error("viewing key required");
  }

  async notes(): Promise<never> {
    throw new Error("STRK20 note discovery is not available yet; use MemoryNoteSource");
  }

  toJSON() {
    return { viewingKey: "[redacted]" };
  }
}
