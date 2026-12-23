import { hash, RpcProvider } from "starknet";
import { decodeGuards } from "./chain.js";
import {
  channelKey,
  decodeNoteAmount,
  derivePublicKey,
  noteId,
  nullifier,
  type TokenSnapshot,
} from "./nav.js";
import type { OnchainGuards, VaultState } from "./types.js";

/** `starknet::VALIDATED`, the short string 'VALID'. */
export const VALIDATED = 0x56414c4944n;

/** A note on the vault's own channel, as the leader lists it. */
/** How far `unspentNotes` looks on one token before giving up. */
const MAX_NOTES_PER_TOKEN = 256;
/** Empty indexes in a row that end the walk, so a skipped index never hides later notes. */
const MAX_INDEX_GAP = 16;

export interface NoteRef {
  token: bigint;
  index: number;
}

/** What never changes about a vault from our factory. */
export interface VaultInfo {
  vault: bigint;
  leader: bigint;
  asset: bigint;
  pool: bigint;
  anonymizer: bigint;
  tradeGuard: bigint;
  navReporter: bigint;
  routers: bigint[];
  tokens: bigint[];
  guards: OnchainGuards;
}

const hex = (v: bigint) => "0x" + v.toString(16);

/**
 * Reads vaults and the pool over RPC. Every read the guardian relies on comes from the chain,
 * never from the request: the request only says which vault and which notes.
 */
export class ChainReader {
  private readonly infos = new Map<bigint, VaultInfo>();

  constructor(
    readonly provider: RpcProvider,
    readonly factory: bigint,
  ) {}

  async call(to: bigint, entrypoint: string, calldata: bigint[] = [], block?: number) {
    const result = await this.provider.callContract(
      { contractAddress: hex(to), entrypoint, calldata: calldata.map(hex) },
      block ?? "latest",
    );
    return result.map((x) => BigInt(x));
  }

  async now(): Promise<number> {
    const block = await this.provider.getBlockWithTxHashes("latest");
    return Number(block.timestamp);
  }

  /** The vault's fixed setup, after checking it came from our factory. */
  async vault(vault: bigint): Promise<VaultInfo> {
    const cached = this.infos.get(vault);
    if (cached) return cached;
    const [isVault] = await this.call(this.factory, "is_vault", [vault]);
    if (isVault !== 1n) throw new Error("not a vault from this factory");
    const [leader] = await this.call(vault, "leader");
    const [asset] = await this.call(vault, "asset");
    const infra = await this.call(vault, "infrastructure");
    const routers = await this.call(vault, "routers");
    const tokens = await this.call(vault, "tracked_tokens");
    const guards = decodeGuards(await this.call(vault, "guards"));
    const info: VaultInfo = {
      vault,
      leader: leader!,
      asset: asset!,
      pool: infra[0]!,
      anonymizer: infra[1]!,
      tradeGuard: infra[2]!,
      navReporter: infra[3]!,
      routers: routers.slice(1),
      tokens: tokens.slice(1),
      guards,
    };
    this.infos.set(vault, info);
    return info;
  }

  /** Whether `account` signed `hash`, asked of the account itself, as the vault asks it. */
  async signedBy(account: bigint, hash: bigint, signature: bigint[]): Promise<boolean> {
    try {
      const [result] = await this.call(account, "is_valid_signature", [
        hash,
        BigInt(signature.length),
        ...signature,
      ]);
      return result === VALIDATED || result === 1n;
    } catch {
      return false;
    }
  }

  async publicKey(pool: bigint, vault: bigint): Promise<bigint> {
    const [key] = await this.call(pool, "get_public_key", [vault]);
    return key!;
  }

  /**
   * Amounts of the listed notes that exist and are unspent, read from the pool with the vault's
   * key. Notes the pool doesn't hold, or that are spent, count as zero.
   */
  async noteAmounts(
    info: VaultInfo,
    poolKey: bigint,
    notes: NoteRef[],
    block?: number,
  ): Promise<{ note: NoteRef; amount: bigint }[]> {
    const pub = derivePublicKey(poolKey);
    if ((await this.publicKey(info.pool, info.vault)) !== pub) throw new Error("not the vault's pool key");
    const ck = channelKey(info.vault, poolKey, info.vault, pub);
    const out = [];
    for (const note of notes) {
      const [packed] = await this.call(info.pool, "get_note", [noteId(ck, note.token, note.index)], block);
      if (!packed) {
        out.push({ note, amount: 0n });
        continue;
      }
      const [spent] = await this.call(info.pool, "nullifier_exists", [
        nullifier(ck, note.token, note.index, poolKey),
      ], block);
      out.push({ note, amount: spent === 1n ? 0n : decodeNoteAmount(packed, ck, note.token, note.index) });
    }
    return out;
  }

  /**
   * DEMO: every unspent note the vault holds on its own channel, for the given tokens, read from
   * the pool at `block`. The leader numbers each token's notes 0, 1, 2, ... so this walks the
   * indexes until it meets a run of empty ones.
   */
  async unspentNotes(info: VaultInfo, poolKey: bigint, tokens: bigint[], block?: number): Promise<NoteRef[]> {
    const pub = derivePublicKey(poolKey);
    const ck = channelKey(info.vault, poolKey, info.vault, pub);
    const out: NoteRef[] = [];
    for (const token of tokens) {
      let empty = 0;
      for (let index = 0; index < MAX_NOTES_PER_TOKEN && empty < MAX_INDEX_GAP; index++) {
        const [packed] = await this.call(info.pool, "get_note", [noteId(ck, token, index)], block);
        if (!packed) {
          empty++;
          continue;
        }
        empty = 0;
        const [spent] = await this.call(info.pool, "nullifier_exists", [nullifier(ck, token, index, poolKey)], block);
        if (spent !== 1n) out.push({ token, index });
      }
    }
    return out;
  }

  /** The vault as the guards see it: proven NAV, flags, prices, and notes plus public balances. */
  async state(info: VaultInfo, poolKey: bigint, notes: NoteRef[]): Promise<VaultState> {
    const key = (v: bigint) => hex(v);
    const now = await this.now();
    const [count] = await this.call(info.vault, "checkpoint_count");
    let nav = 0n;
    let navTimestamp = 0;
    if (count! > 0n) {
      const cp = await this.call(info.vault, "latest_checkpoint");
      navTimestamp = Number(cp[1]);
      nav = cp[2]! + (cp[3]! << 128n);
    }
    const supply = await this.call(info.vault, "total_supply");
    const locked = await this.call(info.vault, "leader_locked_shares");
    const [halted] = await this.call(info.vault, "is_trading_halted");
    const [escape] = await this.call(info.vault, "is_escape_mode");
    const holdings = new Map<string, bigint>();
    const prices = new Map<string, bigint>();
    const scales = new Map<string, bigint>();
    for (const token of info.tokens) {
      const [decimals] = await this.call(token, "decimals");
      const scale = 10n ** decimals!;
      scales.set(key(token), scale);
      const price = token === info.asset ? scale : (await this.u256(info.vault, "quote", [token, scale, 0n]));
      prices.set(key(token), price);
      holdings.set(key(token), await this.u256(token, "balance_of", [info.vault]));
    }
    for (const { note, amount } of await this.noteAmounts(info, poolKey, notes)) {
      holdings.set(key(note.token), (holdings.get(key(note.token)) ?? 0n) + amount);
    }
    return {
      now,
      nav,
      navTimestamp,
      totalSupply: supply[0]! + (supply[1]! << 128n),
      leaderLockedShares: locked[0]! + (locked[1]! << 128n),
      paused: false,
      tradingHalted: halted === 1n,
      escapeMode: escape === 1n,
      holdings,
      prices,
      scales,
      baseAsset: key(info.asset),
      allowedTokens: new Set(info.tokens.map(key)),
    };
  }

  /**
   * The token prices and balances a snapshot fixed, read from its `SnapshotTaken` event, so the
   * NAV is computed on exactly what the vault hashed.
   */
  async snapshotTokens(vault: bigint, epoch: bigint, block: number): Promise<TokenSnapshot[]> {
    const res = await this.provider.getEvents({
      address: hex(vault),
      from_block: { block_number: block },
      to_block: { block_number: block },
      keys: [[hash.getSelectorFromName("SnapshotTaken")], [hex(epoch)]],
      chunk_size: 100,
    });
    const event = res.events[0];
    if (!event) throw new Error("snapshot event not found");
    const d = event.data.map((x) => BigInt(x));
    // NavSnapshot is 7 felts, then the tokens span.
    const count = Number(d[7]);
    const tokens: TokenSnapshot[] = [];
    for (let i = 0; i < count; i++) {
      const o = 8 + i * 7;
      tokens.push({
        token: d[o]!,
        scale: d[o + 1]! + (d[o + 2]! << 128n),
        price: d[o + 3]! + (d[o + 4]! << 128n),
        vaultBalance: d[o + 5]! + (d[o + 6]! << 128n),
      });
    }
    return tokens;
  }

  private async u256(to: bigint, entrypoint: string, calldata: bigint[]) {
    const r = await this.call(to, entrypoint, calldata);
    return r[0]! + (r[1]! << 128n);
  }
}
