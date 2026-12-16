import { byteArray, hash, num, type Call, type ProviderInterface } from "starknet";

/** Reads and call-building for one deployed PrivateCopyVault. */

export type Checkpoint = {
  epoch: bigint;
  timestamp: bigint;
  nav: bigint;
  totalSupply: bigint;
  sharePriceWad: bigint;
  holdingsCommitment: string;
  /** The block the NAV proof ran against: the snapshot's block. */
  proofBlock: bigint;
};

export type TrackRecord = {
  checkpoints: bigint;
  firstSharePriceWad: bigint;
  latestSharePriceWad: bigint;
  highWaterMarkWad: bigint;
  drawdownBps: number;
  maxDrawdownBps: number;
};

export type WithdrawalStatus = "none" | "pending" | "fulfilled" | "cancelled";

export type WithdrawalRequest = {
  owner: string;
  receiver: string;
  shares: bigint;
  requestedAt: bigint;
  status: WithdrawalStatus;
};

export type VaultFlags = {
  navFresh: boolean;
  tradingAllowed: boolean;
  tradingHalted: boolean;
  escapeMode: boolean;
};

const U128 = 1n << 128n;
const STATUSES: WithdrawalStatus[] = ["none", "pending", "fulfilled", "cancelled"];

/** Reads felts in order, the way Cairo Serde writes them. */
export class FeltReader {
  private index = 0;
  constructor(private readonly felts: string[]) {}

  felt(): bigint {
    const value = this.felts[this.index++];
    if (value === undefined) throw new Error("response too short");
    return BigInt(value);
  }

  u256(): bigint {
    const low = this.felt();
    return low + this.felt() * U128;
  }

  hex(): string {
    return num.toHex64(this.felt());
  }

  bool(): boolean {
    return this.felt() !== 0n;
  }

  /** A Cairo ByteArray: full 31-byte words, then the pending word and its length. */
  text(): string {
    const count = Number(this.felt());
    const data = Array.from({ length: count }, () => num.toHex(this.felt()));
    const pending_word = num.toHex(this.felt());
    const pending_word_len = Number(this.felt());
    return byteArray.stringFromByteArray({ data, pending_word, pending_word_len });
  }
}

/** Decodes a Cairo short string felt, like an older ERC20's symbol. */
export function decodeShortString(felt: string): string {
  let hexText = BigInt(felt).toString(16);
  if (hexText.length % 2) hexText = `0${hexText}`;
  const bytes = Uint8Array.from(hexText.match(/../g) ?? [], (pair) => parseInt(pair, 16));
  return new TextDecoder().decode(bytes.filter((b) => b !== 0));
}

/** What the explorer shows for the private vault. Fees are the same three as the public vault. */
export type PrivateVaultSummary = {
  address: string;
  name: string;
  symbol: string;
  shareDecimals: number;
  leader: string;
  asset: { address: string; symbol: string; decimals: number };
  fees: { entryFeeBps: number; exitFeeBps: number; managementFeeBps: number };
  totalAssets: bigint;
  totalSupply: bigint;
  leaderLockedShares: bigint;
  record: TrackRecord;
  flags: VaultFlags;
};

export function readCheckpoint(r: FeltReader): Checkpoint {
  return {
    epoch: r.felt(),
    timestamp: r.felt(),
    nav: r.u256(),
    totalSupply: r.u256(),
    sharePriceWad: r.u256(),
    holdingsCommitment: r.hex(),
    proofBlock: r.felt(),
  };
}

export function readTrackRecord(r: FeltReader): TrackRecord {
  return {
    checkpoints: r.felt(),
    firstSharePriceWad: r.u256(),
    latestSharePriceWad: r.u256(),
    highWaterMarkWad: r.u256(),
    drawdownBps: Number(r.felt()),
    maxDrawdownBps: Number(r.felt()),
  };
}

export function readWithdrawal(r: FeltReader): WithdrawalRequest {
  return {
    owner: r.hex(),
    receiver: r.hex(),
    shares: r.u256(),
    requestedAt: r.felt(),
    status: STATUSES[Number(r.felt())] ?? "none",
  };
}

/** Return on a share between two checkpoints, in basis points. */
export function returnBps(from: bigint, to: bigint): number {
  if (from === 0n) return 0;
  return Number(((to - from) * 10_000n) / from);
}

const u256 = (value: bigint) => [num.toHex(value % U128), num.toHex(value / U128)];

export class PrivateVaultClient {
  constructor(
    readonly address: string,
    private readonly provider: ProviderInterface,
  ) {}

  private async call(entrypoint: string, calldata: string[] = []): Promise<FeltReader> {
    const result = await this.provider.callContract({
      contractAddress: this.address,
      entrypoint,
      calldata,
    });
    return new FeltReader(result);
  }

  async flags(): Promise<VaultFlags> {
    const [navFresh, tradingAllowed, tradingHalted, escapeMode] = await Promise.all(
      ["is_nav_fresh", "is_trading_allowed", "is_trading_halted", "is_escape_mode"].map(async (name) =>
        (await this.call(name)).bool(),
      ),
    );
    return {
      navFresh: navFresh!,
      tradingAllowed: tradingAllowed!,
      tradingHalted: tradingHalted!,
      escapeMode: escapeMode!,
    };
  }

  async asset(): Promise<{ address: string; decimals: number }> {
    const address = (await this.call("asset")).hex();
    const result = await this.provider.callContract({ contractAddress: address, entrypoint: "decimals" });
    return { address, decimals: Number(new FeltReader(result).felt()) };
  }

  async summary(): Promise<PrivateVaultSummary> {
    const [
      name,
      symbol,
      shareDecimals,
      leader,
      fees,
      totalAssets,
      totalSupply,
      locked,
      record,
      flags,
      asset,
    ] = await Promise.all([
      this.call("name").then((r) => r.text()),
      this.call("symbol").then((r) => r.text()),
      this.call("decimals").then((r) => Number(r.felt())),
      this.call("leader").then((r) => r.hex()),
      this.call("fee_config").then((r) => ({
        entryFeeBps: Number(r.felt()),
        exitFeeBps: Number(r.felt()),
        managementFeeBps: Number(r.felt()),
      })),
      this.call("total_assets").then((r) => r.u256()),
      this.call("total_supply").then((r) => r.u256()),
      this.call("leader_locked_shares").then((r) => r.u256()),
      this.trackRecord(),
      this.flags(),
      this.asset(),
    ]);
    const symbolOfAsset = await this.provider
      .callContract({ contractAddress: asset.address, entrypoint: "symbol" })
      // Old ERC20s return a short string felt; newer ones return a ByteArray.
      .then((r) => (r.length === 1 ? decodeShortString(r[0]!) : new FeltReader(r).text()))
      .catch(() => "");
    return {
      address: num.toHex64(this.address),
      name,
      symbol,
      shareDecimals,
      leader,
      asset: { ...asset, symbol: symbolOfAsset },
      fees,
      totalAssets,
      totalSupply,
      leaderLockedShares: locked,
      record,
      flags,
    };
  }

  async trackRecord(): Promise<TrackRecord> {
    return readTrackRecord(await this.call("track_record"));
  }

  /** The latest `count` checkpoints, oldest first. */
  async recentCheckpoints(count: number): Promise<Checkpoint[]> {
    const total = Number((await this.call("checkpoint_count")).felt());
    const from = Math.max(0, total - count);
    const r = await this.call("checkpoints", [num.toHex(from), num.toHex(count)]);
    const length = Number(r.felt());
    return Array.from({ length }, () => readCheckpoint(r));
  }

  /** The vault account, the contract that holds the vault's notes in the pool. */
  async vaultAccount(): Promise<string> {
    return (await this.call("vault_account")).hex();
  }

  /** The contract whose proven run is the NAV proof. */
  async navReporter(): Promise<string> {
    return (await this.call("nav_reporter")).hex();
  }

  async shareBalance(holder: string): Promise<bigint> {
    return (await this.call("balance_of", [holder])).u256();
  }

  async withdrawal(id: bigint): Promise<WithdrawalRequest> {
    return readWithdrawal(await this.call("withdrawal", [num.toHex(id)]));
  }

  depositCalls(asset: string, assets: bigint, receiver: string, minShares: bigint): Call[] {
    return [
      { contractAddress: asset, entrypoint: "approve", calldata: [this.address, ...u256(assets)] },
      {
        contractAddress: this.address,
        entrypoint: "deposit",
        calldata: [...u256(assets), receiver, ...u256(minShares)],
      },
    ];
  }

  requestWithdrawalCall(shares: bigint, receiver: string): Call {
    return {
      contractAddress: this.address,
      entrypoint: "request_withdrawal",
      calldata: [...u256(shares), receiver],
    };
  }

  cancelWithdrawalCall(id: bigint): Call {
    return { contractAddress: this.address, entrypoint: "cancel_withdrawal", calldata: [num.toHex(id)] };
  }

  /** Selector of the event the vault emits for each accepted NAV proof. */
  static readonly NAV_ACCEPTED = hash.getSelectorFromName("NavAccepted");
}
