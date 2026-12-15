import { BPS, mulDivDown, mulDivUp, navOf, valueOf } from "./math.js";
import type { Address, ServerGuards, TradeRequest, VaultState } from "./types.js";

const U128_MAX = (1n << 128n) - 1n;

/**
 * Splits a move from `tokenIn` to `tokenOut` worth `value` (base-asset units) into trades no
 * larger than the per-trade cap, each with its minimum output at the slippage limit.
 */
export function planTrades(
  state: VaultState,
  guards: ServerGuards,
  tokenIn: Address,
  tokenOut: Address,
  value: bigint,
): TradeRequest[] {
  const nav = navOf(state);
  const cap = mulDivDown(nav, BigInt(guards.maxTradeNavBps), BPS);
  if (cap === 0n) return [];
  const priceIn = state.prices.get(tokenIn);
  const scaleIn = state.scales.get(tokenIn);
  const priceOut = state.prices.get(tokenOut);
  const scaleOut = state.scales.get(tokenOut);
  if (!priceIn || !scaleIn || !priceOut || !scaleOut) throw new Error("missing price");

  const trades: TradeRequest[] = [];
  let remaining = value;
  while (remaining > 0n) {
    const slice = remaining > cap ? cap : remaining;
    const amountIn = mulDivDown(slice, scaleIn, priceIn);
    if (amountIn === 0n) break;
    const fairOut = mulDivDown(valueOf(amountIn, priceIn, scaleIn), scaleOut, priceOut);
    const minAmountOut = mulDivUp(fairOut, BPS - BigInt(guards.maxSlippageBps), BPS);
    trades.push({ tokenIn, tokenOut, amountIn, minAmountOut });
    remaining -= slice;
  }
  return trades;
}

/**
 * Calldata for `PrivateSwapAnonymizer::privacy_invoke`, in Cairo Serde order. The leader's
 * wallet puts this in the STRK20 invoke action; the pool forwards it unchanged.
 */
export function privacyInvokeCalldata(
  trade: TradeRequest,
  noteId: bigint,
  route: bigint[] = [],
): string[] {
  if (trade.amountIn > U128_MAX || trade.minAmountOut > U128_MAX) {
    throw new Error("amount does not fit in u128");
  }
  return [
    trade.tokenIn,
    hex(trade.amountIn),
    trade.tokenOut,
    hex(trade.minAmountOut),
    hex(noteId),
    hex(BigInt(route.length)),
    ...route.map(hex),
  ];
}

function hex(value: bigint): string {
  return "0x" + value.toString(16);
}
