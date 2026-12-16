import {
  CallData,
  Contract,
  RpcProvider,
  num,
  uint256,
  type BigNumberish,
  type Call,
  type ProviderInterface,
  type Uint256,
} from "starknet";

import { ERC20_ABI } from "@/lib/abi/erc20";
import { PRICE_ORACLE_ABI } from "@/lib/abi/price-oracle";
import { VAULT_ABI } from "@/lib/abi/vault";

export type TokenInfo = { address: string; symbol: string; decimals: number };

export type FeeConfig = { entryFeeBps: number; exitFeeBps: number; managementFeeBps: number };

export type Holding = TokenInfo & { balance: bigint; valueInAsset: bigint };

export type VaultOverview = {
  address: string;
  name: string;
  symbol: string;
  shareDecimals: number;
  asset: TokenInfo;
  leader: string;
  owner: string;
  /** Where entry, exit and management fees go. */
  treasury: string;
  priceOracle: string;
  fees: FeeConfig;
  maxSlippageBps: number;
  paused: boolean;
  totalAssets: bigint;
  totalSupply: bigint;
  holdings: Holding[];
  /** Shares the leader holds in their own vault: their money at stake beside followers'. */
  leaderShares: bigint;
};

/** What the explorer needs for one vault, without pricing every holding. */
export type VaultSummary = Omit<VaultOverview, "holdings" | "owner" | "treasury" | "priceOracle">;

export type UserPosition = { shares: bigint; assetBalance: bigint; assetAllowance: bigint };

export type TokenAmount = { token: string; amount: bigint };

/** Normalizes an address returned by the RPC to a 0x-prefixed, 64-nibble hex string. */
export function toAddress(value: BigNumberish): string {
  return num.toHex64(value);
}

/** Normalizes a u256 the typed ABI may return as a number, bigint or low/high pair. */
export function toBigInt(value: BigNumberish | Uint256): bigint {
  return typeof value === "object" ? uint256.uint256ToBN(value) : BigInt(value);
}

/** Read and call-building access to one deployed CopyTradingVault. */
export class VaultClient {
  readonly address: string;
  private readonly provider: ProviderInterface;
  private readonly vault;
  private readonly tokenInfo = new Map<string, Promise<TokenInfo>>();

  constructor(address: string, provider: ProviderInterface) {
    this.address = toAddress(address);
    this.provider = provider;
    this.vault = new Contract({
      abi: VAULT_ABI,
      address: this.address,
      providerOrAccount: provider,
    }).typedv2(VAULT_ABI);
  }

  static fromRpc(address: string, rpcUrl: string): VaultClient {
    return new VaultClient(address, new RpcProvider({ nodeUrl: rpcUrl }));
  }

  private erc20(address: string) {
    return new Contract({ abi: ERC20_ABI, address, providerOrAccount: this.provider }).typedv2(ERC20_ABI);
  }

  /** Symbol and decimals of a token, cached for the life of the client. */
  token(address: string): Promise<TokenInfo> {
    const key = toAddress(address);
    let info = this.tokenInfo.get(key);
    if (!info) {
      const erc20 = this.erc20(key);
      info = Promise.all([erc20.symbol(), erc20.decimals()]).then(([symbol, decimals]) => ({
        address: key,
        symbol: String(symbol),
        decimals: Number(decimals),
      }));
      info.catch(() => this.tokenInfo.delete(key));
      this.tokenInfo.set(key, info);
    }
    return info;
  }

  async overview(): Promise<VaultOverview> {
    const v = this.vault;
    const [name, symbol, decimals, assetAddress, leader, owner, oracle, fees, slippage, tracked] =
      await Promise.all([
        v.name(),
        v.symbol(),
        v.decimals(),
        v.asset(),
        v.leader(),
        v.owner(),
        v.price_oracle(),
        v.fee_config(),
        v.max_slippage_bps(),
        v.tracked_tokens(),
      ]);
    const [paused, totalAssets, totalSupply, asset, leaderShares, treasury] = await Promise.all([
      v.is_paused(),
      v.total_assets(),
      v.total_supply(),
      this.token(toAddress(assetAddress)),
      v.balance_of(leader),
      v.treasury(),
    ]);

    const oracleContract = new Contract({
      abi: PRICE_ORACLE_ABI,
      address: toAddress(oracle),
      providerOrAccount: this.provider,
    }).typedv2(PRICE_ORACLE_ABI);

    const holdings = await Promise.all(
      tracked.map(async (raw): Promise<Holding> => {
        const address = toAddress(raw);
        const [info, balance] = await Promise.all([
          this.token(address),
          this.erc20(address).balance_of(this.address),
        ]);
        const amount = toBigInt(balance);
        const valueInAsset =
          address === asset.address || amount === 0n
            ? amount
            : toBigInt(await oracleContract.quote(address, amount, asset.address));
        return { ...info, balance: amount, valueInAsset };
      }),
    );

    return {
      address: this.address,
      name: String(name),
      symbol: String(symbol),
      shareDecimals: Number(decimals),
      asset,
      leader: toAddress(leader),
      owner: toAddress(owner),
      treasury: toAddress(treasury),
      priceOracle: toAddress(oracle),
      fees: {
        entryFeeBps: Number(fees.entry_fee_bps),
        exitFeeBps: Number(fees.exit_fee_bps),
        managementFeeBps: Number(fees.management_fee_bps),
      },
      maxSlippageBps: Number(slippage),
      paused: Boolean(paused),
      totalAssets: toBigInt(totalAssets),
      totalSupply: toBigInt(totalSupply),
      holdings,
      leaderShares: toBigInt(leaderShares),
    };
  }

  async summary(): Promise<VaultSummary> {
    const v = this.vault;
    const [name, symbol, decimals, assetAddress, leader, fees, slippage, paused, totalAssets, totalSupply] =
      await Promise.all([
        v.name(),
        v.symbol(),
        v.decimals(),
        v.asset(),
        v.leader(),
        v.fee_config(),
        v.max_slippage_bps(),
        v.is_paused(),
        v.total_assets(),
        v.total_supply(),
      ]);
    const [asset, leaderShares] = await Promise.all([
      this.token(toAddress(assetAddress)),
      v.balance_of(leader),
    ]);
    return {
      address: this.address,
      name: String(name),
      symbol: String(symbol),
      shareDecimals: Number(decimals),
      asset,
      leader: toAddress(leader),
      fees: {
        entryFeeBps: Number(fees.entry_fee_bps),
        exitFeeBps: Number(fees.exit_fee_bps),
        managementFeeBps: Number(fees.management_fee_bps),
      },
      maxSlippageBps: Number(slippage),
      paused: Boolean(paused),
      totalAssets: toBigInt(totalAssets),
      totalSupply: toBigInt(totalSupply),
      leaderShares: toBigInt(leaderShares),
    };
  }

  async position(user: string, asset: string): Promise<UserPosition> {
    const token = this.erc20(toAddress(asset));
    const [shares, assetBalance, assetAllowance] = await Promise.all([
      this.vault.balance_of(user),
      token.balance_of(user),
      token.allowance(user, this.address),
    ]);
    return {
      shares: toBigInt(shares),
      assetBalance: toBigInt(assetBalance),
      assetAllowance: toBigInt(assetAllowance),
    };
  }

  async previewDeposit(assets: bigint): Promise<bigint> {
    return toBigInt(await this.vault.preview_deposit(assets));
  }

  async previewRedeem(shares: bigint): Promise<TokenAmount[]> {
    const amounts = await this.vault.preview_redeem(shares);
    return amounts.map((item) => ({ token: toAddress(item.token), amount: toBigInt(item.amount) }));
  }

  /** Oracle value of `amount` of `tokenIn` expressed in `tokenOut`. */
  async quote(oracle: string, tokenIn: string, amount: bigint, tokenOut: string): Promise<bigint> {
    const contract = new Contract({
      abi: PRICE_ORACLE_ABI,
      address: oracle,
      providerOrAccount: this.provider,
    }).typedv2(PRICE_ORACLE_ABI);
    return toBigInt(await contract.quote(tokenIn, amount, tokenOut));
  }

  /** Approve then deposit, sent as one multicall. Skips the approval if the allowance covers it. */
  depositCalls(
    asset: string,
    assets: bigint,
    receiver: string,
    minShares: bigint,
    allowance: bigint,
  ): Call[] {
    const calls: Call[] = [];
    if (allowance < assets) {
      calls.push({
        contractAddress: toAddress(asset),
        entrypoint: "approve",
        calldata: CallData.compile({ spender: this.address, amount: u256(assets) }),
      });
    }
    calls.push({
      contractAddress: this.address,
      entrypoint: "deposit",
      calldata: CallData.compile({
        assets: u256(assets),
        receiver,
        min_shares: u256(minShares),
      }),
    });
    return calls;
  }

  /** Mints test units of a mock token. Real tokens reject this call. */
  testMintCall(token: string, recipient: string, amount: bigint): Call {
    return {
      contractAddress: toAddress(token),
      entrypoint: "mint",
      calldata: CallData.compile({ recipient, amount: u256(amount) }),
    };
  }

  redeemCall(shares: bigint, receiver: string): Call {
    return {
      contractAddress: this.address,
      entrypoint: "redeem",
      calldata: CallData.compile({ shares: u256(shares), receiver }),
    };
  }

  swapCall(tokenIn: string, tokenOut: string, amountIn: bigint, minAmountOut: bigint): Call {
    return {
      contractAddress: this.address,
      entrypoint: "execute_swap",
      calldata: CallData.compile({
        token_in: tokenIn,
        token_out: tokenOut,
        amount_in: u256(amountIn),
        min_amount_out: u256(minAmountOut),
        route: [],
      }),
    };
  }
}

function u256(value: bigint): Uint256 {
  return uint256.bnToUint256(value);
}
