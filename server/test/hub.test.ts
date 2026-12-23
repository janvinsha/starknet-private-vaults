import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ec, type Account } from "starknet";
import { describe, expect, it } from "vitest";
import { hashActions, serializeActions, testRouterRoute, tradeActions, guardedCalls } from "../src/actions.js";
import { approvalHash } from "../src/approval.js";
import { parseApprove } from "../src/http.js";
import { verifyDisclosure } from "../src/disclosure.js";
import { autoNavMessage, disclosureMessage, GuardianHub, navMessage, navTarget, RequestError } from "../src/hub.js";
import {
  channelKey,
  derivePublicKey,
  expectedOutput,
  holdingsSaltFor,
  noteId,
  nullifier,
  snapshotHash,
  tokensHash,
  type TokenSnapshot,
} from "../src/nav.js";
import { GuardianSigner, JOINT } from "../src/signer.js";
import { ChainReader, type VaultInfo } from "../src/vaults.js";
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
      maxAutoNavLife: 30n * 86_400n,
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

  describe("automatic NAVs", () => {
    const DAY = 86_400n;
    const consent = (expires: bigint) => ({
      vault: VAULT,
      expires,
      leaderSignature: leaderSign(autoNavMessage(VAULT), expires),
      poolKey: POOL_KEY,
    });
    // A proven NAV `age` seconds old, as `latest_checkpoint` returns it (epoch, timestamp, ...).
    const provenAgo = (age: number) => fakeChain({
      snapshot: [1n, BigInt(NOW - age), 7n, 0n, 0n, 0n, 0n],
      checkpoints: [[1n, BigInt(NOW - age)]],
    });

    it("turns on only with the leader's signature, the vault's pool key and a bounded expiry", async () => {
      const { hub: h } = await hub(provenAgo(60));
      const expires = BigInt(NOW) + 7n * DAY;
      await expect(h.enableAutoNav({ ...consent(expires), leaderSignature: leaderSign(navMessage(VAULT, 1n), expires) }))
        .rejects.toThrow("not signed by the vault's leader");
      await expect(h.enableAutoNav({ ...consent(expires), poolKey: POOL_KEY + 1n })).rejects.toThrow("pool key");
      await expect(h.enableAutoNav(consent(BigInt(NOW) + 31n * DAY))).rejects.toThrow("expiry");
      const out = await h.enableAutoNav(consent(expires));
      expect(out.fresh).toEqual({ posted: [], reason: "NAV is fresh" });
      expect(await h.autoNavVaults()).toEqual([{ vault: hex(VAULT), until: expires }]);
    });

    it("posts once the NAV is past half its allowed age, finding the notes itself", async () => {
      const { hub: h } = await hub(provenAgo(13 * 3600));
      const calls: unknown[][] = [];
      (h as unknown as { proveNav: (...a: unknown[]) => Promise<{ epoch: bigint }> }).proveNav = async (...a) => {
        calls.push(a);
        return { epoch: 2n };
      };
      expect(await h.keepFresh(VAULT)).toEqual({ posted: [], reason: "automatic NAVs are off" });
      await h.enableAutoNav(consent(BigInt(NOW) + DAY));
      expect(calls).toHaveLength(2);
      const [, epoch, needsSnapshot, key] = calls[0]!;
      expect([epoch, needsSnapshot, key]).toEqual([2n, true, POOL_KEY]);
    });

    it("waits for the vault's minimum time between snapshots", async () => {
      const { hub: h } = await hub(fakeChain({
        snapshot: [1n, BigInt(NOW - 600), 7n, 0n, 0n, 0n, 0n],
        checkpoints: [[1n, BigInt(NOW - 2 * 86_400)]],
      }));
      const out = await h.enableAutoNav(consent(BigInt(NOW) + DAY));
      expect(out.fresh).toEqual({ posted: [], reason: "too soon for a new snapshot" });
    });

    it("keeps the test price feed fresh for vaults that read it", async () => {
      const PRAGMA = 0x9a9an;
      const base = provenAgo(60);
      const chain = Object.assign(Object.create(null), base, {
        call: async (to: bigint, entrypoint: string, calldata: bigint[] = []) => {
          if (entrypoint === "oracle") return [PRAGMA, 172_800n, 3n];
          if (entrypoint === "get_data_median")
            return calldata[1] === 0x1n ? [100n, 8n, BigInt(NOW - 100_000), 5n, 1n] : [7n, 8n, BigInt(NOW - 10), 5n, 1n];
          return base.call(to, entrypoint, calldata);
        },
      }) as ChainReader;
      const dir = await mkdtemp(join(tmpdir(), "veilfund-hub-"));
      const h = new GuardianHub(chain, new GuardianSigner(0x6a4d1an, 0x6aan, CHAIN), {} as Account, {
        chainId: CHAIN, dataDir: dir, maxApprovalLife: 600n, maxAutoNavLife: 30n * DAY,
        testPragma: PRAGMA, testPricePairs: [0x1n, 0x2n], guards: serverGuards,
      });
      const sent: unknown[] = [];
      (h as unknown as { send: (c: unknown) => Promise<string> }).send = async (c) => {
        sent.push(c);
        return "0x1";
      };
      await h.enableAutoNav(consent(BigInt(NOW) + DAY));
      expect(sent).toEqual([[{
        contractAddress: hex(PRAGMA),
        entrypoint: "set_response",
        calldata: [0x1n, 100n, 8n, BigInt(NOW), 5n, 1n].map(hex),
      }]]);
    });

    it("finds the vault's unspent notes on its own channel", async () => {
      const pub = derivePublicKey(POOL_KEY);
      const ck = channelKey(VAULT, POOL_KEY, VAULT, pub);
      const held = new Map([[noteId(ck, 0x1n, 0), 5n], [noteId(ck, 0x1n, 1), 6n], [noteId(ck, 0x1n, 2), 7n], [noteId(ck, 0x2n, 0), 8n], [noteId(ck, 0x2n, 5), 9n]]);
      const spent = new Set([nullifier(ck, 0x1n, 1, POOL_KEY)]);
      const reader = new ChainReader({} as never, 0n);
      reader.call = async (_to: bigint, entrypoint: string, calldata: bigint[] = []) => {
        if (entrypoint === "get_note") return [held.get(calldata[0]!) ?? 0n, 0n];
        if (entrypoint === "nullifier_exists") return [spent.has(calldata[0]!) ? 1n : 0n];
        throw new Error(entrypoint);
      };
      expect(await reader.unspentNotes(info, POOL_KEY, [0x1n, 0x2n])).toEqual([
        { token: 0x1n, index: 0 },
        { token: 0x1n, index: 2 },
        { token: 0x2n, index: 0 },
        { token: 0x2n, index: 5 },
      ]);
    });
  });

  describe("NAV holdings", () => {
    // Snapshot of epoch 1: 300 of token 1 in the vault itself, nothing of token 2. The pool holds
    // two notes for the vault: 700 of token 1 and 5 whole token 2.
    const tokens: TokenSnapshot[] = [
      { token: 0x1n, scale: 1_000_000n, price: 1_000_000n, vaultBalance: 300n },
      { token: 0x2n, scale: 10n ** 18n, price: 3_000_000_000n, vaultBalance: 0n },
    ];
    const poolNotes = [
      { note: { token: 0x1n, index: 0 }, amount: 700n },
      { note: { token: 0x2n, index: 0 }, amount: 5n * 10n ** 18n },
    ];
    const snapHash = snapshotHash(1n, 1000n, tokensHash(tokens));

    function navChain() {
      const base = fakeChain({ snapshot: [1n, BigInt(NOW), 42n, 0n, 0n, tokensHash(tokens), snapHash] });
      const sent: unknown[] = [];
      const reporterInputs: { notes: number; salt: bigint }[] = [];
      const chain = {
        ...base,
        vault: base.vault,
        now: base.now,
        publicKey: base.publicKey,
        signedBy: base.signedBy,
        snapshotTokens: async () => tokens,
        unspentNotes: async () => poolNotes.map((n) => n.note),
        noteAmounts: async () => poolNotes,
        call: async (to: bigint, entrypoint: string, calldata: bigint[] = []) => {
          if (entrypoint === "compute_nav") {
            // The reporter adds the notes the guardian passed, as the Cairo program does.
            const count = Number(calldata[3 + tokens.length * 7]);
            const salt = calldata.at(-1)!;
            reporterInputs.push({ notes: count, salt });
            const passed = poolNotes.slice(0, count).map((n) => ({
              sender: VAULT,
              channelKey: 0n,
              tokenIndex: tokens.findIndex((t) => t.token === n.note.token),
              index: n.note.index,
              amount: n.amount,
            }));
            const out = expectedOutput(
              { vault: VAULT, ownerPrivateKey: POOL_KEY, tokens, notes: passed, holdingsSalt: salt },
              { epoch: 1n, snapshotHash: snapHash },
            );
            return [BigInt(out.length), ...out];
          }
          return (base as unknown as { call: (t: bigint, e: string) => Promise<bigint[]> }).call(to, entrypoint);
        },
      } as unknown as ChainReader;
      return { chain, sent, reporterInputs };
    }

    async function navHub() {
      const { chain, sent, reporterInputs } = navChain();
      const { hub: h } = await hub(chain);
      (h as unknown as { send: (c: unknown) => Promise<string> }).send = async (c) => {
        sent.push(c);
        return "0x7a";
      };
      return { h, sent, reporterInputs };
    }

    it("counts the vault's notes in the pool and saves a disclosure that opens the commitment", async () => {
      const { h, sent, reporterInputs } = await navHub();
      const expires = BigInt(NOW + 300);
      const res = await h.postNav({
        vault: VAULT,
        epoch: 1n,
        expires,
        leaderSignature: leaderSign(navMessage(VAULT, 1n), expires),
        poolKey: POOL_KEY,
      });
      // Both pool notes reached the reporter: 300 + 700 of token 1, plus 5 of token 2 at 3,000 each.
      expect(reporterInputs).toEqual([{ notes: 2, salt: holdingsSaltFor(POOL_KEY, VAULT, 1n) }]);
      expect(res.nav).toBe(1000n + 15_000_000_000n);
      expect(sent).toHaveLength(1);
      expect(res.disclosure.holdings).toEqual([
        { token: "0x1", amount: "1000" },
        { token: "0x2", amount: (5n * 10n ** 18n).toString() },
      ]);
      expect(verifyDisclosure(res.disclosure, res.holdingsCommitment)).toBe(true);

      // The leader can fetch it again later; nobody else can.
      const later = await h.disclosure({ vault: VAULT, epoch: 1n, expires, leaderSignature: leaderSign(disclosureMessage(VAULT, 1n), expires) });
      expect(later).toEqual(res.disclosure);
      await expect(
        h.disclosure({ vault: VAULT, epoch: 1n, expires, leaderSignature: leaderSign(navMessage(VAULT, 1n), expires) }),
      ).rejects.toThrow("not signed by the vault's leader");
      await expect(
        h.disclosure({ vault: VAULT, epoch: 2n, expires, leaderSignature: leaderSign(disclosureMessage(VAULT, 2n), expires) }),
      ).rejects.toThrow("no saved disclosure");
    });

    it("derives each epoch's salt from the pool key, so it can always be rebuilt", () => {
      expect(holdingsSaltFor(POOL_KEY, VAULT, 1n)).toBe(holdingsSaltFor(POOL_KEY, VAULT, 1n));
      expect(holdingsSaltFor(POOL_KEY, VAULT, 1n)).not.toBe(holdingsSaltFor(POOL_KEY, VAULT, 2n));
      expect(holdingsSaltFor(POOL_KEY, VAULT, 1n)).not.toBe(holdingsSaltFor(POOL_KEY + 1n, VAULT, 1n));
    });
  });
});
