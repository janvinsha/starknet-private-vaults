import type { OpenedNote } from "./nav.js";

/**
 * Reads the notes the vault account owns in the STRK20 pool. The private key never leaves the
 * implementation.
 */
export interface NoteSource {
  /** Unspent notes to the vault account, with the amounts the pool holds for them. */
  notes(): Promise<OpenedNote[]>;
}

/** In-memory notes for tests and local demos. */
export class MemoryNoteSource implements NoteSource {
  constructor(private readonly state: OpenedNote[]) {}

  async notes() {
    return this.state;
  }
}

/**
 * Note discovery through the STRK20 indexer. The pool keeps notes in plain storage keyed by note
 * id; finding which ids belong to the vault account means scanning channels opened to it, which
 * the Privacy SDK does with the indexer's discovery service. Access to that service on Sepolia is
 * still to be arranged, so this refuses to run rather than silently report an empty vault.
 */
export class Strk20NoteSource implements NoteSource {
  constructor(private readonly privateKey: bigint) {
    if (privateKey === 0n) throw new Error("vault account key required");
  }

  async notes(): Promise<never> {
    throw new Error("STRK20 note discovery is not connected yet; use MemoryNoteSource");
  }

  toJSON() {
    return { privateKey: "[redacted]" };
  }
}
