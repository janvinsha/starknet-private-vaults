import { GuardEngine } from "./guards.js";
import type { GuardianSigner } from "./signer.js";
import type { JsonStore } from "./store.js";
import { privacyInvokeCalldata } from "./trades.js";
import { valueOf } from "./math.js";
import type { GuardResult, TradeRecord, TradeRequest, VaultState } from "./types.js";

export interface ServiceState {
  trades: TradeRecord[];
}

/** Ties guards, signing and history together. Reading chain state is injected. */
export class StrategyService {
  constructor(
    private readonly guards: GuardEngine,
    private readonly signer: GuardianSigner,
    private readonly store: JsonStore<ServiceState>,
    private readonly readState: () => Promise<VaultState>,
  ) {}

  /**
   * Checks a trade the leader proposes and, if it passes, co-signs the leader's transaction
   * hash. The hash must be of a transaction whose only call is the pool's invoke carrying
   * `calldata`; the wallet that builds it is the leader's.
   */
  async cosignTrade(
    trade: TradeRequest,
    noteId: bigint,
    transactionHash: bigint,
  ): Promise<GuardResult & { calldata?: string[]; signature?: [string, string] }> {
    const state = await this.readState();
    const saved = await this.store.load();
    const result = this.guards.checkTrade(state, trade, saved.trades);
    if (!result.ok) return result;
    const calldata = privacyInvokeCalldata(trade, noteId);
    const signature = this.signer.sign(transactionHash);
    const value = valueOf(
      trade.amountIn,
      state.prices.get(trade.tokenIn)!,
      state.scales.get(trade.tokenIn)!,
    );
    saved.trades.push({ at: state.now, value });
    await this.store.save(saved);
    return { ...result, calldata, signature };
  }
}
