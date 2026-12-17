import type { OnchainGuards, ServerGuards, VaultState } from "../src/types.js";

export const USDC = "0x1";
export const WETH = "0x2";
export const STRK = "0x3";
export const ONE_USDC = 1_000_000n;
export const ONE_ETH = 10n ** 18n;

export const onchainGuards: OnchainGuards = {
  maxNavAge: 86_400n,
  minEpochInterval: 3_600n,
  lossStopBps: 2_000,
  minLeaderStakeBps: 500,
  payoutToleranceBps: 50,
  vaultDepositCap: 0n,
  depositorCap: 0n,
  escapeDelay: 259_200n,
  escapeUnshieldWindow: 172_800n,
  maxTradeBps: 5_000,
  maxSlippageBps: 100,
};

export const serverGuards: ServerGuards = {
  maxTradeNavBps: 1_000,
  maxDailyTurnoverBps: 3_000,
  maxPositionBps: 6_000,
  maxSlippageBps: 100,
  tradeCooldown: 300,
};

/** 10,000 USDC vault, 10% leader stake, fresh NAV. */
export function vaultState(overrides: Partial<VaultState> = {}): VaultState {
  return {
    now: 1_000_000,
    nav: 10_000n * ONE_USDC,
    navTimestamp: 999_000,
    totalSupply: 10_000n * ONE_USDC * 1_000n,
    leaderLockedShares: 1_000n * ONE_USDC * 1_000n,
    paused: false,
    tradingHalted: false,
    escapeMode: false,
    holdings: new Map([
      [USDC, 10_000n * ONE_USDC],
      [WETH, 0n],
    ]),
    prices: new Map([
      [USDC, ONE_USDC],
      [WETH, 3_000n * ONE_USDC],
    ]),
    scales: new Map([
      [USDC, ONE_USDC],
      [WETH, ONE_ETH],
    ]),
    baseAsset: USDC,
    allowedTokens: new Set([USDC, WETH]),
    ...overrides,
  };
}
