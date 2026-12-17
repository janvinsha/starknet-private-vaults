import {
  guardedCalls,
  hashActions,
  selector,
  tradeActions,
  type Call,
  type TradeActionsInput,
} from "./actions.js";
import type { GuardEngine } from "./guards.js";
import { valueOf } from "./math.js";
import type { GuardianSigner } from "./signer.js";
import type { JsonStore } from "./store.js";
import type { GuardResult, TradeRecord, VaultState } from "./types.js";

export interface ServiceState {
  trades: TradeRecord[];
}

/** What the leader asks the guardian to co-sign: one shadow-account trade. */
export interface TradeProposal extends Omit<TradeActionsInput, "calls"> {
  /** Router calls between the guard's `begin` and `end`, from the router's quote. */
  route: Call[];
  /** The least of `tokenOut` the trade may return; the guard's `end` checks it. */
  minOut: bigint;
  /** Unix seconds after which the approval is void. */
  expires: bigint;
}

export interface Approval {
  actionsHash: bigint;
  expires: bigint;
  guardianSignature: bigint[];
}

export interface ServiceConfig {
  vault: bigint;
  anonymizer: bigint;
  tradeGuard: bigint;
  routers: Set<bigint>;
  /** Longest an approval may stay valid, in seconds. */
  maxApprovalLife: bigint;
}

const APPROVE = selector("approve");

/**
 * The guardian side of the vault. It co-signs a trade only when the guards pass and the trade has
 * the exact shape the vault accepts; the vault and the trade guard check everything again on
 * chain, so a bug here can refuse a good trade but cannot let a bad one through.
 */
export class StrategyService {
  constructor(
    private readonly config: ServiceConfig,
    private readonly guards: GuardEngine,
    private readonly signer: GuardianSigner,
    private readonly store: JsonStore<ServiceState>,
    private readonly readState: () => Promise<VaultState>,
  ) {}

  async approveTrade(p: TradeProposal): Promise<GuardResult & { approval?: Approval }> {
    const reasons = this.shapeProblems(p);
    if (reasons.length > 0) return { ok: false, reasons };
    const state = await this.readState();
    if (p.expires <= BigInt(state.now) || p.expires > BigInt(state.now) + this.config.maxApprovalLife)
      return { ok: false, reasons: ["approval expiry out of range"] };

    const trade = {
      tokenIn: hex(p.note.token),
      tokenOut: hex(p.tokenOut),
      amountIn: p.amountIn,
      minAmountOut: p.minOut,
    };
    const saved = await this.store.load();
    const result = this.guards.checkTrade(state, trade, saved.trades);
    if (!result.ok) return result;

    const calls = guardedCalls(this.config.tradeGuard, p.note.token, p.tokenOut, p.minOut, p.route);
    const actionsHash = hashActions(tradeActions({ ...p, calls }));
    const guardianSignature = this.signer.approve(this.config.vault, actionsHash, p.expires);
    saved.trades.push({
      at: state.now,
      value: valueOf(p.amountIn, state.prices.get(trade.tokenIn)!, state.scales.get(trade.tokenIn)!),
    });
    await this.store.save(saved);
    return { ...result, approval: { actionsHash, expires: p.expires, guardianSignature } };
  }

  /** The checks the vault's policy makes on a trade's shape, repeated before signing. */
  private shapeProblems(p: TradeProposal): string[] {
    const reasons: string[] = [];
    if (p.vault !== this.config.vault) reasons.push("not this vault");
    if (p.anonymizer !== this.config.anonymizer) reasons.push("not the anonymizer");
    if (p.note.token === p.tokenOut) reasons.push("same token in and out");
    if (p.route.length === 0) reasons.push("empty route");
    for (const call of p.route) {
      const toRouter = this.config.routers.has(call.to);
      const approveToRouter =
        call.to === p.note.token &&
        call.selector === APPROVE &&
        call.calldata.length === 3 &&
        this.config.routers.has(call.calldata[0]!);
      if (!toRouter && !approveToRouter) reasons.push("route call not to a router");
    }
    return reasons;
  }
}

/** Token keys in `VaultState` maps are lower-case hex with no leading zeros. */
function hex(v: bigint) {
  return "0x" + v.toString(16);
}
