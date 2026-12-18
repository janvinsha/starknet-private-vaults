import { num, type Call, type ProviderInterface } from "starknet";

import { FeltReader, decodeShortString, toAddress, u256 } from "./felt";

/** Reads and call-building for one PrivateVault, matching `src/interfaces/private_vault.cairo`. */

export type FeeConfig = { entryFeeBps: number; exitFeeBps: number; managementFeeBps: number };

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
  maxTradeBps: number;
  maxSlippageBps: number;
};

export type Checkpoint = {
  epoch: bigint;
  timestamp: bigint;
  nav: bigint;
  totalSupply: bigint;
  /** Base asset per share, scaled by 1e18, priced the way the vault prices shares. */
  sharePriceWad: bigint;
  holdingsCommitment: string;
  /** The block whose pool state the NAV proof read. */
  proofBlock: bigint;
};

export type Snapshot = {
  epoch: bigint;
  timestamp: bigint;
  blockNumber: bigint;
  totalSupply: bigint;
  tokensHash: string;
  snapshotHash: string;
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
  id: bigint;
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

/** Whether a waiting request can be paid out now, as `fulfill_withdrawal` checks it. */
export type PayoutCheck = { owed: bigint; pay: bigint; blocker: string | null };

export type TokenInfo = { address: string; symbol: string; decimals: number };

export type VaultSummary = {
  address: string;
  name: string;
  symbol: string;
  shareDecimals: number;
  asset: TokenInfo;
  leader: string;
  guardian: string;
  fees: FeeConfig;
  guards: Guards;
  /** Every token the vault may hold, the asset first. */
  tokens: string[];
  /** Latest proven NAV, in base asset. Zero until the first proof. */
  totalAssets: bigint;
  totalSupply: bigint;
  leaderLockedShares: bigint;
  record: TrackRecord;
  snapshot: Snapshot;
  withdrawalCount: bigint;
  flags: VaultFlags;
};

export type Position = {
  shares: bigint;
  assetBalance: bigint;
  allowance: bigint;
  /** Withdrawal requests this wallet made, newest first. */
  withdrawals: WithdrawalRequest[];
};

const STATUSES: WithdrawalStatus[] = ["none", "pending", "fulfilled", "cancelled"];

export const readFees = (r: FeltReader): FeeConfig => ({
  entryFeeBps: r.number(),
  exitFeeBps: r.number(),
  managementFeeBps: r.number(),
});

export const readGuards = (r: FeltReader): Guards => ({
  maxNavAge: r.felt(),
  minEpochInterval: r.felt(),
  lossStopBps: r.number(),
  minLeaderStakeBps: r.number(),
  payoutToleranceBps: r.number(),
  vaultDepositCap: r.u256(),
  depositorCap: r.u256(),
  escapeDelay: r.felt(),
  escapeUnshieldWindow: r.felt(),
  maxTradeBps: r.number(),
  maxSlippageBps: r.number(),
});

export const readCheckpoint = (r: FeltReader): Checkpoint => ({
  epoch: r.felt(),
  timestamp: r.felt(),
  nav: r.u256(),
  totalSupply: r.u256(),
  sharePriceWad: r.u256(),
  holdingsCommitment: r.hex(),
  proofBlock: r.felt(),
});

export const readSnapshot = (r: FeltReader): Snapshot => ({
  epoch: r.felt(),
  timestamp: r.felt(),
  blockNumber: r.felt(),
  totalSupply: r.u256(),
  tokensHash: r.hex(),
  snapshotHash: r.hex(),
});

export const readTrackRecord = (r: FeltReader): TrackRecord => ({
  checkpoints: r.felt(),
  firstSharePriceWad: r.u256(),
  latestSharePriceWad: r.u256(),
  highWaterMarkWad: r.u256(),
  drawdownBps: r.number(),
  maxDrawdownBps: r.number(),
});

export const readWithdrawal = (id: bigint, r: FeltReader): WithdrawalRequest => ({
  id,
  owner: r.hex(),
  receiver: r.hex(),
  shares: r.u256(),
  requestedAt: r.felt(),
  status: STATUSES[r.number()] ?? "none",
});

/** How far back a position looks for the wallet's withdrawal requests. */
export const WITHDRAWAL_SCAN = 200;
/** Checkpoints read per call. */
const CHECKPOINT_PAGE = 100;

/** Reads an ERC20's symbol, whether it returns a ByteArray or an older short string felt. */
export async function tokenInfo(provider: ProviderInterface, address: string): Promise<TokenInfo> {
  const [decimals, symbol] = await Promise.all([
    provider
      .callContract({ contractAddress: address, entrypoint: "decimals" })
      .then((r) => Number(BigInt(r[0]!))),
    provider
      .callContract({ contractAddress: address, entrypoint: "symbol" })
      .then((r) => (r.length === 1 ? decodeShortString(r[0]!) : new FeltReader(r).text()))
      .catch(() => ""),
  ]);
  return { address: toAddress(address), symbol, decimals };
}

export class VaultClient {
  readonly address: string;

  constructor(
    address: string,
    private readonly provider: ProviderInterface,
  ) {
    this.address = toAddress(address);
  }

  private async call(entrypoint: string, calldata: string[] = []): Promise<FeltReader> {
    const result = await this.provider.callContract({ contractAddress: this.address, entrypoint, calldata });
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

  async summary(): Promise<VaultSummary> {
    const assetAddress = (await this.call("asset")).hex();
    const [
      name,
      symbol,
      shareDecimals,
      asset,
      leader,
      guardian,
      fees,
      guards,
      tokens,
      totalAssets,
      totalSupply,
      leaderLockedShares,
      record,
      snapshot,
      withdrawalCount,
      flags,
    ] = await Promise.all([
      this.call("name").then((r) => r.text()),
      this.call("symbol").then((r) => r.text()),
      this.call("decimals").then((r) => r.number()),
      tokenInfo(this.provider, assetAddress),
      this.call("leader").then((r) => r.hex()),
      this.call("guardian").then((r) => r.hex()),
      this.call("fee_config").then(readFees),
      this.call("guards").then(readGuards),
      this.call("tracked_tokens").then((r) => r.array((x) => x.hex())),
      this.call("total_assets").then((r) => r.u256()),
      this.call("total_supply").then((r) => r.u256()),
      this.call("leader_locked_shares").then((r) => r.u256()),
      this.call("track_record").then(readTrackRecord),
      this.call("latest_snapshot").then(readSnapshot),
      this.call("withdrawal_count").then((r) => r.felt()),
      this.flags(),
    ]);
    return {
      address: this.address,
      name,
      symbol,
      shareDecimals,
      asset,
      leader,
      guardian,
      fees,
      guards,
      tokens,
      totalAssets,
      totalSupply,
      leaderLockedShares,
      record,
      snapshot,
      withdrawalCount,
      flags,
    };
  }

  /** Every accepted NAV, oldest first. */
  async checkpoints(): Promise<Checkpoint[]> {
    const total = Number((await this.call("checkpoint_count")).felt());
    const pages: Promise<Checkpoint[]>[] = [];
    for (let from = 0; from < total; from += CHECKPOINT_PAGE) {
      const count = Math.min(CHECKPOINT_PAGE, total - from);
      pages.push(
        this.call("checkpoints", [num.toHex(from), num.toHex(count)]).then((r) => r.array(readCheckpoint)),
      );
    }
    return (await Promise.all(pages)).flat();
  }

  async withdrawal(id: bigint): Promise<WithdrawalRequest> {
    return readWithdrawal(id, await this.call("withdrawal", [num.toHex(id)]));
  }

  /** The withdrawal requests among the latest `WITHDRAWAL_SCAN` that `owner` made, newest first. */
  async withdrawalsOf(owner: string, count: bigint): Promise<WithdrawalRequest[]> {
    const ids: bigint[] = [];
    for (let id = count - 1n; id >= 0n && ids.length < WITHDRAWAL_SCAN; id--) ids.push(id);
    const all = await Promise.all(ids.map((id) => this.withdrawal(id)));
    return all.filter((w) => BigInt(w.owner) === BigInt(owner));
  }

  /** Requests still waiting to be paid, among the latest `WITHDRAWAL_SCAN`, oldest first. */
  async pendingWithdrawals(count: bigint): Promise<WithdrawalRequest[]> {
    const ids: bigint[] = [];
    for (let id = count - 1n; id >= 0n && ids.length < WITHDRAWAL_SCAN; id--) ids.push(id);
    const all = await Promise.all(ids.map((id) => this.withdrawal(id)));
    return all.filter((w) => w.status === "pending").reverse();
  }

  async position(user: string, asset: string, withdrawalCount: bigint): Promise<Position> {
    const erc20 = (entrypoint: string, calldata: string[]) =>
      this.provider
        .callContract({ contractAddress: asset, entrypoint, calldata })
        .then((r) => new FeltReader(r).u256());
    const [shares, assetBalance, allowance, withdrawals] = await Promise.all([
      this.call("balance_of", [user]).then((r) => r.u256()),
      erc20("balance_of", [user]),
      erc20("allowance", [user, this.address]),
      this.withdrawalsOf(user, withdrawalCount),
    ]);
    return { shares, assetBalance, allowance, withdrawals };
  }

  async previewDeposit(assets: bigint): Promise<bigint> {
    return (await this.call("preview_deposit", u256(assets))).u256();
  }

  async previewWithdrawal(shares: bigint): Promise<bigint> {
    return (await this.call("preview_withdrawal", u256(shares))).u256();
  }

  /**
   * What a waiting request is owed in the base asset and what to pay it, or why it can't be paid
   * yet. Mirrors `fulfill_withdrawal`: after the first NAV the request is priced at a NAV posted
   * after it, that NAV must be fresh, and the vault pays from its unshielded balance.
   */
  async payoutCheck(w: WithdrawalRequest, asset: string, toleranceBps: number): Promise<PayoutCheck> {
    const [owed, count, fresh, balance] = await Promise.all([
      this.previewWithdrawal(w.shares),
      this.call("checkpoint_count").then((r) => r.felt()),
      this.call("is_nav_fresh").then((r) => r.bool()),
      this.provider
        .callContract({ contractAddress: asset, entrypoint: "balance_of", calldata: [this.address] })
        .then((r) => new FeltReader(r).u256()),
    ]);
    // Half the payout tolerance on top, so a small NAV move between this read and the
    // transaction doesn't make it fail.
    const pay = owed + (owed * BigInt(toleranceBps)) / 20_000n;
    let blocker: string | null = null;
    if (count > 0n) {
      const latest = readCheckpoint(await this.call("latest_checkpoint"));
      if (latest.timestamp < w.requestedAt) blocker = "Waiting for a NAV posted after your request.";
      else if (!fresh) blocker = "Waiting for a fresh NAV.";
    }
    if (!blocker && balance < pay)
      blocker = "The vault's money is still in the pool. The leader unshields enough to pay it.";
    return { owed, pay, blocker };
  }

  /** Pays a request in the base asset. The owner, receiver, leader or guardian may call it. */
  fulfillCall(id: bigint, asset: string, amount: bigint): Call {
    return {
      contractAddress: this.address,
      entrypoint: "fulfill_withdrawal",
      calldata: [num.toHex(id), "0x1", asset, ...u256(amount)],
    };
  }

  /** Approve, then deposit: shares go to `receiver`. */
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

  /** The leader's first-loss stake: approve, then a deposit whose shares stay locked. */
  leaderStakeCalls(asset: string, assets: bigint, minShares: bigint): Call[] {
    return [
      { contractAddress: asset, entrypoint: "approve", calldata: [this.address, ...u256(assets)] },
      {
        contractAddress: this.address,
        entrypoint: "deposit_leader_stake",
        calldata: [...u256(assets), ...u256(minShares)],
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

  triggerEscapeCall(id: bigint): Call {
    return { contractAddress: this.address, entrypoint: "trigger_escape", calldata: [num.toHex(id)] };
  }

  redeemInKindCall(shares: bigint, receiver: string): Call {
    return {
      contractAddress: this.address,
      entrypoint: "redeem_in_kind",
      calldata: [...u256(shares), receiver],
    };
  }

  /** Opens a NAV epoch. Anyone may call it once the minimum interval has passed. */
  snapshotCall(): Call {
    return { contractAddress: this.address, entrypoint: "snapshot", calldata: [] };
  }
}
