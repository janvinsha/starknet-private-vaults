import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ec, type Account } from "starknet";
import { describe, expect, it } from "vitest";
import { hashActions, serializeActions, testRouterRoute, tradeActions, guardedCalls } from "../src/actions.js";
import { approvalHash } from "../src/approval.js";
import { parseApprove } from "../src/http.js";
import { GuardianHub, navMessage, navTarget, RequestError } from "../src/hub.js";
import { channelKey, derivePublicKey } from "../src/nav.js";
import { GuardianSigner, JOINT } from "../src/signer.js";
import type { ChainReader, VaultInfo } from "../src/vaults.js";
import { ONE_ETH, ONE_USDC, onchainGuards, serverGuards, vaultState } from "./fixtures.js";

const CHAIN = "SN_SEPOLIA";
const VAULT = 0xa017n;
const LEADER_KEY = 0x1ead3en;
const LEADER = 0x1eadn;
const POOL_KEY = 0x5ec2e7n;
const NOW = 1_000_000;

const info: VaultInfo = {
  vault: VAULT,
  leader: LEADER,
  asset: 0x1n,
  pool: 0x9001n,
  anonymizer: 0xa1n,
  tradeGuard: 0x6an,
  navReporter: 0x4e9n,
  routers: [0xden],
  tokens: [0x1n, 0x2n],
  guards: onchainGuards,
};

const hex = (v: bigint) => "0x" + v.toString(16);
const leaderPub = ec.starkCurve.getPublicKey(hex(LEADER_KEY));

function leaderSign(actions: bigint, expires: bigint): bigint[] {
  const h = approvalHash(CHAIN, LEADER, VAULT, actions, expires);
  const s = ec.starkCurve.sign(hex(h), hex(LEADER_KEY));
  return [s.r, s.s];
}

function fakeChain(opts: { registered?: boolean; snapshot?: bigint[]; checkpoints?: bigint[][] } = {}) {
  const pub = opts.registered === false ? 0n : derivePublicKey(POOL_KEY);
  const snapshot = opts.snapshot ?? [0n, 0n, 0n, 0n, 0n, 0n, 0n];
  const checkpoints = opts.checkpoints ?? [];
  return {
    vault: async (v: bigint) => {
      if (v !== VAULT) throw new RequestError("not a vault from this factory", 404);
      return info;
    },
    now: async () => NOW,
    publicKey: async () => pub,
    signedBy: async (account: bigint, h: bigint, sig: bigint[]) =>
      account === LEADER && sig.length === 2 && ec.starkCurve.verify(new ec.starkCurve.Signature(sig[0]!, sig[1]!).toBytes("compact"), hex(h), leaderPub),
    state: async () => vaultState(),
    call: async (_to: bigint, entrypoint: string) => {
      if (entrypoint === "latest_snapshot") return snapshot;
      if (entrypoint === "checkpoint_count") return [BigInt(checkpoints.length)];
      if (entrypoint === "latest_checkpoint") return checkpoints.at(-1)!;
      throw new Error(`unexpected call ${entrypoint}`);
    },
  } as unknown as ChainReader;
}

async function hub(chain = fakeChain()) {
  const dir = await mkdtemp(join(tmpdir(), "veilfund-hub-"));
  const signer = new GuardianSigner(0x6a4d1an, 0x6aan, CHAIN);
  return {
    signer,
    hub: new GuardianHub(chain, signer, {} as Account, {
      chainId: CHAIN,
      dataDir: dir,
      maxApprovalLife: 600n,
      guards: serverGuards,
    }),
  };
}

describe("hosted guardian", () => {
  it("co-signs a shield only when the leader signed the same actions", async () => {
    const { hub: h, signer } = await hub();
    const expires = BigInt(NOW + 300);
    const pub = derivePublicKey(POOL_KEY);
    const actions = [
      { kind: "Deposit" as const, token: 0x1n, amount: 500n },
      { kind: "CreateEncNote" as const, recipient: VAULT, recipientPublicKey: pub, token: 0x1n, amount: 500n, index: 0, salt: 9n },
    ];
    const hash = hashActions(actions);
    const proposal = { kind: "shield" as const, token: 0x1n, amount: 500n, index: 0, salt: 9n };

    const out = await h.approve({ vault: VAULT, expires, leaderSignature: leaderSign(hash, expires), proposal });
    expect(out.actionsHash).toBe(hash);
    expect(out.actions).toEqual(serializeActions(actions));
    expect(out.guardianSignature).toEqual(signer.approve(VAULT, hash, expires));
    expect(out.signature[0]).toBe(JOINT);

    await expect(
      h.approve({ vault: VAULT, expires, leaderSignature: leaderSign(hash + 1n, expires), proposal }),
    ).rejects.toThrow("not signed by the vault's leader");
  });

  it("refuses expiries out of range, foreign tokens and unknown vaults", async () => {
    const { hub: h } = await hub();
    const proposal = { kind: "shield" as const, token: 0x1n, amount: 1n, index: 0, salt: 1n };
    await expect(h.approve({ vault: VAULT, expires: BigInt(NOW), leaderSignature: [], proposal })).rejects.toThrow("expiry");
    await expect(h.approve({ vault: VAULT, expires: BigInt(NOW + 3600), leaderSignature: [], proposal })).rejects.toThrow("expiry");
    await expect(
      h.approve({ vault: VAULT, expires: BigInt(NOW + 60), leaderSignature: [], proposal: { ...proposal, token: 0x99n } }),
    ).rejects.toThrow("token not allowed");
    await expect(h.approve({ vault: 0xbadn, expires: BigInt(NOW + 60), leaderSignature: [], proposal })).rejects.toThrow("not a vault");
  });

  it("registers only an unregistered vault", async () => {
    const { hub: h } = await hub(fakeChain({ registered: false }));
    const expires = BigInt(NOW + 60);
    const hash = hashActions([
      { kind: "SetViewingKey", random: 3n },
      { kind: "OpenChannel", recipient: VAULT, index: 0, random: 3n, salt: 4n },
    ]);
    const out = await h.approve({ vault: VAULT, expires, leaderSignature: leaderSign(hash, expires), proposal: { kind: "register", random: 3n, salt: 4n } });
    expect(out.actionsHash).toBe(hash);
    const { hub: registered } = await hub();
    await expect(
      registered.approve({ vault: VAULT, expires, leaderSignature: leaderSign(hash, expires), proposal: { kind: "register", random: 3n, salt: 4n } }),
    ).rejects.toThrow("already registered");
  });

  it("runs the guards on a trade and signs the trade they passed", async () => {
    const { hub: h, signer } = await hub();
    const expires = BigInt(NOW + 300);
    const pub = derivePublicKey(POOL_KEY);
    const minOut = (3n * ONE_ETH * 99n) / 1000n;
    const route = testRouterRoute(0xden, 0x1n, 0x2n, 900n * ONE_USDC, minOut);
    const trade = {
      dapp: 0x5645494c46554e44n,
      nonce: 0n,
      shadow: 0x5badn,
      note: { token: 0x1n, index: 0, amount: 10_000n * ONE_USDC },
      amountIn: 900n * ONE_USDC,
      tokenOut: 0x2n,
      outNoteId: 0xabcn,
      outIndex: 1,
      changeIndex: 2,
      changeSalt: 77n,
      random: 0x54n,
      minOut,
      route,
    };
    const ck = channelKey(VAULT, POOL_KEY, VAULT, pub);
    const hash = hashActions(
      tradeActions({
        ...trade,
        vault: VAULT,
        vaultPublicKey: pub,
        anonymizer: info.anonymizer,
        note: { ...trade.note, channelKey: ck },
        calls: guardedCalls(info.tradeGuard, 0x1n, 0x2n, minOut, route),
      }),
    );
    const req = { vault: VAULT, expires, leaderSignature: leaderSign(hash, expires), poolKey: POOL_KEY, notes: [{ token: 0x1n, index: 0 }] };
    const out = await h.approve({ ...req, proposal: { kind: "trade", ...trade } });
    expect(out.guardianSignature).toEqual(signer.approve(VAULT, hash, expires));

    // A trade of 30% of NAV breaks the guardian's 10% limit even though the leader signed it.
    const big = { ...trade, amountIn: 3_000n * ONE_USDC, route: testRouterRoute(0xden, 0x1n, 0x2n, 3_000n * ONE_USDC, minOut) };
    const bigHash = hashActions(
      tradeActions({
        ...big,
        vault: VAULT,
        vaultPublicKey: pub,
        anonymizer: info.anonymizer,
        note: { ...big.note, channelKey: ck },
        calls: guardedCalls(info.tradeGuard, 0x1n, 0x2n, minOut, big.route),
      }),
    );
    await expect(
      h.approve({ ...req, leaderSignature: leaderSign(bigHash, expires), proposal: { kind: "trade", ...big } }),
    ).rejects.toThrow();
  });

  it("picks the epoch the next NAV is for", async () => {
    expect(await navTarget(fakeChain(), VAULT)).toEqual({ epoch: 1n, needsSnapshot: true });
    const snap = [2n, 0n, 0n, 0n, 0n, 0n, 0n];
    expect(await navTarget(fakeChain({ snapshot: snap, checkpoints: [[1n]] }), VAULT)).toEqual({ epoch: 2n, needsSnapshot: false });
    expect(await navTarget(fakeChain({ snapshot: snap, checkpoints: [[1n], [2n]] }), VAULT)).toEqual({ epoch: 3n, needsSnapshot: true });
  });

  it("asks the leader to sign the vault and epoch for a NAV", async () => {
    const { hub: h } = await hub();
    const expires = BigInt(NOW + 60);
    const req = {
      vault: VAULT,
      epoch: 1n,
      expires,
      leaderSignature: leaderSign(navMessage(VAULT, 2n), expires),
      poolKey: POOL_KEY,
      notes: [],
      holdingsSalt: 1n,
    };
    await expect(h.postNav(req)).rejects.toThrow("not signed by the vault's leader");
    await expect(h.postNav({ ...req, epoch: 5n })).rejects.toThrow("NAV is for epoch 1");
  });

  it("parses approve requests strictly", () => {
    const body = {
      vault: "0xa017",
      expires: "1000060",
      leaderSignature: ["0x1", "0x2"],
      proposal: { kind: "shield", token: "0x1", amount: "500", index: 0, salt: "9" },
    };
    expect(parseApprove(body).proposal).toEqual({ kind: "shield", token: 1n, amount: 500n, index: 0, salt: 9n });
    expect(() => parseApprove({ ...body, proposal: { kind: "drain" } })).toThrow("unknown proposal kind");
    expect(() => parseApprove({ ...body, leaderSignature: "0x1" })).toThrow("bad leaderSignature");
  });
});
