import { BPS, mulDivDown, mulDivUp, navOf, valueOf } from "./math.js";
import type {
  GuardResult,
  OnchainGuards,
  ServerGuards,
  TradeRecord,
  TradeRequest,
  VaultState,
} from "./types.js";

const DAY = 86_400;

/**
 * Decides whether the guardian co-signs a trade. The chain enforces the rules it can see
 * (NAV freshness, loss stop, leader stake, escape mode, the anonymizer's floor and size cap);
 * this repeats them so the server never signs something that will fail, and adds the rules
 * that need the private holdings: position size, turnover and cooldown.
 */
export class GuardEngine {
  constructor(
    private readonly onchain: OnchainGuards,
    private readonly server: ServerGuards,
  ) {}

  checkTrade(state: VaultState, trade: TradeRequest, history: TradeRecord[]): GuardResult {
    const reasons: string[] = [];
    const fail = (reason: string) => reasons.push(reason);

    if (state.paused) fail("vault is paused");
    if (state.tradingHalted) fail("loss stop has halted trading");
    if (state.escapeMode) fail("vault is in escape mode");
    if (state.now > state.navTimestamp + Number(this.onchain.maxNavAge)) fail("NAV is stale");
    if (state.totalSupply === 0n) fail("vault has no shares");
    else if (
      state.leaderLockedShares * BPS <
      state.totalSupply * BigInt(this.onchain.minLeaderStakeBps)
    )
      fail("leader stake below minimum");

    if (!state.allowedTokens.has(trade.tokenIn)) fail("input token not allowed");
    if (!state.allowedTokens.has(trade.tokenOut)) fail("output token not allowed");
    if (trade.tokenIn === trade.tokenOut) fail("same token in and out");
    if (trade.amountIn <= 0n) fail("zero amount");

    const held = state.holdings.get(trade.tokenIn) ?? 0n;
    if (trade.amountIn > held) fail("trade larger than holdings");

    if (reasons.length > 0) return { ok: false, reasons };

    const priceIn = state.prices.get(trade.tokenIn)!;
    const scaleIn = state.scales.get(trade.tokenIn)!;
    const priceOut = state.prices.get(trade.tokenOut);
    const scaleOut = state.scales.get(trade.tokenOut);
    if (priceOut === undefined || scaleOut === undefined) {
      return { ok: false, reasons: ["no price for output token"] };
    }
    const nav = navOf(state);
    const value = valueOf(trade.amountIn, priceIn, scaleIn);

    if (value * BPS > nav * BigInt(this.server.maxTradeNavBps)) fail("trade too large for NAV");

    const since = state.now - DAY;
    const turnover = history.filter((t) => t.at > since).reduce((sum, t) => sum + t.value, 0n);
    if ((turnover + value) * BPS > nav * BigInt(this.server.maxDailyTurnoverBps))
      fail("daily turnover limit reached");

    const last = history.reduce((m, t) => Math.max(m, t.at), 0);
    if (last > 0 && state.now < last + this.server.tradeCooldown) fail("trade cooldown active");

    // Fair output and the lowest acceptable minimum.
    const fairOut = mulDivDown(value, scaleOut, priceOut);
    const floor = mulDivUp(fairOut, BPS - BigInt(this.server.maxSlippageBps), BPS);
    if (trade.minAmountOut < floor) fail("minimum output below slippage limit");

    if (trade.tokenOut !== state.baseAsset) {
      const after = (state.holdings.get(trade.tokenOut) ?? 0n) + fairOut;
      const afterValue = valueOf(after, priceOut, scaleOut);
      if (afterValue * BPS > nav * BigInt(this.server.maxPositionBps))
        fail("position would exceed limit");
    }

    return { ok: reasons.length === 0, reasons };
  }
}
