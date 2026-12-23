import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { guardedCalls, hashActions, testRouterRoute, tradeActions } from "../src/actions.js";
import { decodeGuards } from "../src/chain.js";
import { GuardEngine } from "../src/guards.js";
import { parseProposal } from "../src/http.js";
import { StrategyService, type ServiceState, type TradeProposal } from "../src/service.js";
import { GuardianSigner } from "../src/signer.js";
import { JsonStore } from "../src/store.js";
import { ONE_ETH, ONE_USDC, onchainGuards, serverGuards, vaultState } from "./fixtures.js";

const VAULT = 0xa017n;
const ANON = 0xa1n;
const GUARD = 0x6an;
const ROUTER = 0xden;

function proposal(overrides: Partial<TradeProposal> = {}): TradeProposal {
  const minOut = (3n * ONE_ETH * 99n) / 1000n; // 0.297 WETH for 900 USDC, 1% under fair
  return {
    vault: VAULT,
    vaultPublicKey: 0x1234n,
    anonymizer: ANON,
    dapp: 0x5645494c46554e44n,
    nonce: 0n,
    shadow: 0x5badn,
    note: { channelKey: 0xc4n, token: 0x1n, index: 0, amount: 10_000n * ONE_USDC },
    amountIn: 900n * ONE_USDC,
    tokenOut: 0x2n,
    outNoteId: 0xabcn,
    outIndex: 1,
    changeIndex: 2,
    changeSalt: 77n,
    random: 0x54n,
    minOut,
    expires: 1_000_300n,
    route: testRouterRoute(ROUTER, 0x1n, 0x2n, 900n * ONE_USDC, minOut),
    ...overrides,
  };
}

async function service() {
  const dir = await mkdtemp(join(tmpdir(), "veilfund-"));
  const store = new JsonStore<ServiceState>(join(dir, "state.json"), { trades: [] });
  const signer = new GuardianSigner(0x6a4d1an, 0x6aan, "SN_SEPOLIA");
  const svc = new StrategyService(
    { vault: VAULT, anonymizer: ANON, tradeGuard: GUARD, routers: new Set([ROUTER]), maxApprovalLife: 600n },
    new GuardEngine(onchainGuards, serverGuards),
    signer,
    store,
    async () => vaultState(),
  );
  return { svc, signer, store };
}

describe("guardian trade approval", () => {
  it("signs the exact actions the vault will hash", async () => {
    const { svc, signer, store } = await service();
    const p = proposal();
    const result = await svc.approveTrade(p);
    expect(result.reasons).toEqual([]);
    const calls = guardedCalls(GUARD, 0x1n, 0x2n, p.minOut, p.route);
    const expected = hashActions(tradeActions({ ...p, calls }));
    expect(result.approval!.actionsHash).toBe(expected);
    expect(result.approval!.guardianSignature).toEqual(signer.approve(VAULT, expected, p.expires));
    expect((await store.load()).trades).toHaveLength(1);
  });

  it("refuses a route that calls something other than a router", async () => {
    const { svc } = await service();
    const route = [{ to: 0xbadn, selector: 1n, calldata: [] }];
    expect((await svc.approveTrade(proposal({ route }))).reasons).toContain("route call not to a router");
  });

  it("refuses another vault, another anonymizer and a long-lived approval", async () => {
    const { svc } = await service();
    expect((await svc.approveTrade(proposal({ vault: 1n }))).ok).toBe(false);
    expect((await svc.approveTrade(proposal({ anonymizer: 1n }))).ok).toBe(false);
    expect((await svc.approveTrade(proposal({ expires: 2_000_000n }))).reasons).toEqual([
      "approval expiry out of range",
    ]);
  });

  it("refuses a minimum below the slippage limit", async () => {
    const { svc } = await service();
    const result = await svc.approveTrade(proposal({ minOut: 1n }));
    expect(result.reasons).toContain("minimum output below slippage limit");
    expect(result.approval).toBeUndefined();
  });

  it("enforces the cooldown between trades", async () => {
    const { svc } = await service();
    expect((await svc.approveTrade(proposal())).ok).toBe(true);
    expect((await svc.approveTrade(proposal({ nonce: 1n }))).reasons).toContain("trade cooldown active");
  });
});

describe("parsing", () => {
  it("reads a proposal sent as JSON", () => {
    const p = proposal();
    const json = JSON.parse(
      JSON.stringify(p, (_k, v) => (typeof v === "bigint" ? "0x" + v.toString(16) : v)),
    );
    expect(parseProposal(json)).toEqual(p);
    expect(() => parseProposal({ ...json, outIndex: -1 })).toThrow("bad outIndex");
  });

  it("decodes the vault's guards", () => {
    const felts = [86_400n, 3_600n, 2_000n, 500n, 50n, 5n, 1n, 0n, 0n, 259_200n, 172_800n, 5_000n, 100n];
    const g = decodeGuards(felts);
    expect(g.vaultDepositCap).toBe(5n + (1n << 128n));
    expect(g.maxSlippageBps).toBe(100);
    expect(() => decodeGuards(felts.slice(1))).toThrow();
  });
});
