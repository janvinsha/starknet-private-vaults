import { byteArray, hash, num, type Call, type ProviderInterface } from "starknet";

/** Reads and call-building for one deployed PrivateCopyVault. */

export type Checkpoint = {
  epoch: bigint;
  timestamp: bigint;
  nav: bigint;
  totalSupply: bigint;
  sharePriceWad: bigint;
  holdingsCommitment: string;
  poolRoot: string;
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

export type NumberedWithdrawal = WithdrawalRequest & { id: bigint };

export type NavSnapshot = {
  epoch: bigint;
  timestamp: bigint;
  blockNumber: bigint;
  totalSupply: bigint;
  tokensHash: string;
  snapshotHash: string;
};

export type Guards = {
  maxNavAge: bigint;
  minEpochInterval: bigint;
  lossStopBps: number;
  minLeaderStakeBps: number;
  payoutToleranceBps: number;
  vaultDepositCap: bigint;
  depositorCap: bigint;
  escapeDelay: bigint;
  escapeUnshieldWindow: bigint;
};

export type FeeConfig = { entryFeeBps: number; exitFeeBps: number; managementFeeBps: number };

export type NavReport = { epoch: bigint; poolRoot: string; nav: bigint; holdingsCommitment: string };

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
}

export function readCheckpoint(r: FeltReader): Checkpoint {
  return {
    epoch: r.felt(),
    timestamp: r.felt(),
    nav: r.u256(),
    totalSupply: r.u256(),
    sharePriceWad: r.u256(),
    holdingsCommitment: r.hex(),
    poolRoot: r.hex(),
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

export function readSnapshot(r: FeltReader): NavSnapshot {
  return {
    epoch: r.felt(),
    timestamp: r.felt(),
    blockNumber: r.felt(),
    totalSupply: r.u256(),
    tokensHash: r.hex(),
    snapshotHash: r.hex(),
  };
}

export function readGuards(r: FeltReader): Guards {
  return {
    maxNavAge: r.felt(),
    minEpochInterval: r.felt(),
    lossStopBps: Number(r.felt()),
    minLeaderStakeBps: Number(r.felt()),
    payoutToleranceBps: Number(r.felt()),
    vaultDepositCap: r.u256(),
    depositorCap: r.u256(),
    escapeDelay: r.felt(),
    escapeUnshieldWindow: r.felt(),
  };
}

export function readFeeConfig(r: FeltReader): FeeConfig {
  return {
    entryFeeBps: Number(r.felt()),
    exitFeeBps: Number(r.felt()),
    managementFeeBps: Number(r.felt()),
  };
}

function decodeShortString(value: bigint): string {
  let hex = value.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const bytes = hex.match(/../g) ?? [];
  return String.fromCharCode(...bytes.map((pair) => parseInt(pair, 16)).filter((code) => code !== 0));
}

/** Decodes a Cairo ByteArray (`[n, ...words, pending_word, pending_len]`), or a short string. */
export function readText(felts: string[]): string {
  if (felts.length === 1) return decodeShortString(BigInt(felts[0]!));
  const r = new FeltReader(felts);
  const words = Number(r.felt());
  const data = Array.from({ length: words }, () => r.hex());
  const pending_word = r.hex();
  const pending_word_len = Number(r.felt());
  return byteArray.stringFromByteArray({ data, pending_word, pending_word_len });
}

export function reportCalldata(report: NavReport): string[] {
  return [num.toHex(report.epoch), report.poolRoot, ...u256(report.nav), report.holdingsCommitment];
}

/** Return on a share between two checkpoints, in basis points. */
export function returnBps(from: bigint, to: bigint): number {
  if (from === 0n) return 0;
  return Number(((to - from) * 10_000n) / from);
}

function u256(value: bigint): string[] {
  return [num.toHex(value % U128), num.toHex(value / U128)];
}

export class PrivateVaultClient {
  constructor(
    readonly vaultAddress: string,
    private readonly provider: ProviderInterface,
  ) {}

  private async call(entrypoint: string, calldata: string[] = []): Promise<FeltReader> {
    const result = await this.provider.callContract({
      contractAddress: this.vaultAddress,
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

  async withdrawal(id: bigint): Promise<WithdrawalRequest> {
    return readWithdrawal(await this.call("withdrawal", [num.toHex(id)]));
  }

  private async u256(entrypoint: string, calldata: string[] = []): Promise<bigint> {
    return (await this.call(entrypoint, calldata)).u256();
  }

  private async address(entrypoint: string): Promise<string> {
    return (await this.call(entrypoint)).hex();
  }

  async shareDecimals(): Promise<number> {
    return Number((await this.call("decimals")).felt());
  }

  totalSupply(): Promise<bigint> {
    return this.u256("total_supply");
  }

  /** Value of the vault at the latest proven NAV, in the base asset. */
  totalAssets(): Promise<bigint> {
    return this.u256("total_assets");
  }

  balanceOf(owner: string): Promise<bigint> {
    return this.u256("balance_of", [owner]);
  }

  previewDeposit(assets: bigint): Promise<bigint> {
    return this.u256("preview_deposit", u256(assets));
  }

  previewWithdrawal(shares: bigint): Promise<bigint> {
    return this.u256("preview_withdrawal", u256(shares));
  }

  guardian(): Promise<string> {
    return this.address("guardian");
  }

  leader(): Promise<string> {
    return this.address("leader");
  }

  vaultAccount(): Promise<string> {
    return this.address("vault_account");
  }

  priceOracle(): Promise<string> {
    return this.address("price_oracle");
  }

  navVerifier(): Promise<string> {
    return this.address("nav_verifier");
  }

  poolRoots(): Promise<string> {
    return this.address("pool_roots");
  }

  async navProgramHash(): Promise<string> {
    return (await this.call("nav_program_hash")).hex();
  }

  async trackedTokens(): Promise<string[]> {
    const r = await this.call("tracked_tokens");
    return Array.from({ length: Number(r.felt()) }, () => r.hex());
  }

  async guards(): Promise<Guards> {
    return readGuards(await this.call("guards"));
  }

  async feeConfig(): Promise<FeeConfig> {
    return readFeeConfig(await this.call("fee_config"));
  }

  async latestSnapshot(): Promise<NavSnapshot> {
    return readSnapshot(await this.call("latest_snapshot"));
  }

  async checkpointCount(): Promise<number> {
    return Number((await this.call("checkpoint_count")).felt());
  }

  /** The output a valid NAV proof must have for `report` against the latest snapshot. */
  async expectedNavOutput(report: NavReport): Promise<string[]> {
    const r = await this.call("expected_nav_output", reportCalldata(report));
    return Array.from({ length: Number(r.felt()) }, () => r.hex());
  }

  /** Every withdrawal request, newest first. Reads at most `limit` of the latest. */
  async withdrawals(limit = 100): Promise<NumberedWithdrawal[]> {
    const count = BigInt((await this.call("withdrawal_count")).felt());
    const from = count > BigInt(limit) ? count - BigInt(limit) : 0n;
    const ids: bigint[] = [];
    for (let id = count - 1n; id >= from; id--) ids.push(id);
    const requests = await Promise.all(ids.map((id) => this.withdrawal(id)));
    return requests.map((request, i) => ({ ...request, id: ids[i]! }));
  }

  snapshotCall(): Call {
    return { contractAddress: this.vaultAddress, entrypoint: "snapshot", calldata: [] };
  }

  submitNavCall(report: NavReport): Call {
    return { contractAddress: this.vaultAddress, entrypoint: "submit_nav", calldata: reportCalldata(report) };
  }

  fulfillWithdrawalCall(id: bigint, payouts: { token: string; amount: bigint }[]): Call {
    return {
      contractAddress: this.vaultAddress,
      entrypoint: "fulfill_withdrawal",
      calldata: [
        num.toHex(id),
        num.toHex(payouts.length),
        ...payouts.flatMap((payout) => [payout.token, ...u256(payout.amount)]),
      ],
    };
  }

  private get address_(): string {
    return this.vaultAddress;
  }

  depositCalls(asset: string, assets: bigint, receiver: string, minShares: bigint): Call[] {
    return [
      { contractAddress: asset, entrypoint: "approve", calldata: [this.vaultAddress, ...u256(assets)] },
      {
        contractAddress: this.vaultAddress,
        entrypoint: "deposit",
        calldata: [...u256(assets), receiver, ...u256(minShares)],
      },
    ];
  }

  requestWithdrawalCall(shares: bigint, receiver: string): Call {
    return {
      contractAddress: this.vaultAddress,
      entrypoint: "request_withdrawal",
      calldata: [...u256(shares), receiver],
    };
  }

  cancelWithdrawalCall(id: bigint): Call {
    return { contractAddress: this.vaultAddress, entrypoint: "cancel_withdrawal", calldata: [num.toHex(id)] };
  }

  /** Selector of the event the vault emits for each accepted NAV proof. */
  static readonly NAV_ACCEPTED = hash.getSelectorFromName("NavAccepted");
}
