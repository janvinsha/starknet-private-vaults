/** Shared types. Amounts are base units as bigint; addresses are 0x-prefixed hex strings. */

export type Address = string;

export interface TokenInfo {
  address: Address;
  symbol: string;
  decimals: number;
}

/** Mirrors the vault's `Guards` struct. */
export interface OnchainGuards {
  maxNavAge: bigint;
  minEpochInterval: bigint;
  lossStopBps: number;
  minLeaderStakeBps: number;
  payoutToleranceBps: number;
  vaultDepositCap: bigint;
  depositorCap: bigint;
  escapeDelay: bigint;
  escapeUnshieldWindow: bigint;
}

/** Limits only the server enforces, because they need the private holdings. */
export interface ServerGuards {
  /** Largest single trade as a share of NAV, in bps. */
  maxTradeNavBps: number;
  /** Total traded per rolling 24 hours as a share of NAV, in bps. */
  maxDailyTurnoverBps: number;
  /** Largest share of NAV any one non-base token may reach, in bps. */
  maxPositionBps: number;
  /** Most a trade's minimum output may sit below the oracle's fair value, in bps. */
  maxSlippageBps: number;
  /** Seconds between two trades. */
  tradeCooldown: number;
}

/** What the server knows about the vault right now. */
export interface VaultState {
  now: number;
  nav: bigint;
  navTimestamp: number;
  totalSupply: bigint;
  leaderLockedShares: bigint;
  paused: boolean;
  tradingHalted: boolean;
  escapeMode: boolean;
  /** Private plus public holdings per token address. */
  holdings: Map<Address, bigint>;
  /** Value of `10 ** decimals` of each token in base-asset units. */
  prices: Map<Address, bigint>;
  scales: Map<Address, bigint>;
  baseAsset: Address;
  allowedTokens: Set<Address>;
}

export interface TradeRequest {
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  minAmountOut: bigint;
}

export interface TradeRecord {
  at: number;
  value: bigint;
}

export interface GuardResult {
  ok: boolean;
  reasons: string[];
}

export interface TokenAmount {
  token: Address;
  amount: bigint;
}
