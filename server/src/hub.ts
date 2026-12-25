import { type Account } from "starknet";
import { guardedCalls, hashActions, serializeActions, tradeActions, type Call, type ClientAction } from "./actions.js";
import { approvalHash } from "./approval.js";
import { GuardEngine } from "./guards.js";
import {
  channelKey,
  derivePublicKey,
  holdingsCommitment,
  holdingsSaltFor,
  poseidon,
  shortStringFelt,
  serializeNavReportInput,
  tokensHash,
  type NavReportInput,
} from "./nav.js";
import { makeDisclosure, type HoldingsDisclosure } from "./disclosure.js";
import { StrategyService, type ServiceState, type TradeProposal } from "./service.js";
import { GuardianSigner, jointSignature } from "./signer.js";
import { fileStores, type StoreFactory } from "./store.js";
import type { ServerGuards } from "./types.js";
import { ChainReader, type NoteRef, type VaultInfo } from "./vaults.js";

const NAV_TAG = shortStringFelt("VF_NAV");
const AUTO_NAV_TAG = shortStringFelt("VF_AUTO_NAV");
const DISCLOSE_TAG = shortStringFelt("VF_DISCLOSE");

/** Vaults whose leader turned on automatic NAVs: the pool key and how long the consent lasts. */
export interface AutoNavState {
  vaults: Record<string, { poolKey: bigint; until: bigint }>;
}

/** DEMO: each posted NAV's holdings disclosure, by vault then epoch, for the leader to fetch later. */
export interface DisclosureState {
  vaults: Record<string, Record<string, HoldingsDisclosure>>;
}

/** Pool actions a leader asks the guardian to co-sign. The guardian builds the actions itself. */
export type Proposal =
  | { kind: "register"; random: bigint; salt: bigint }
  | { kind: "shield"; token: bigint; amount: bigint; index: number; salt: bigint }
  | {
      kind: "unshield";
      note: NoteRef & { amount: bigint };
      amount: bigint;
      changeIndex: number;
      changeSalt: bigint;
      random: bigint;
    }
  | ({ kind: "trade" } & Omit<TradeProposal, "vault" | "vaultPublicKey" | "anonymizer" | "expires" | "note"> & {
        note: NoteRef & { amount: bigint };
      });

export interface ApproveRequest {
  vault: bigint;
  expires: bigint;
  /** The leader's own signature over the same approval, which proves the leader is asking. */
  leaderSignature: bigint[];
  proposal: Proposal;
  /** Needed for trades: the guards read the vault's holdings from the pool with it. */
  poolKey?: bigint;
  /** The vault's notes on its own channel, for trades. */
  notes?: NoteRef[];
}

export interface NavRequest {
  vault: bigint;
  /** The epoch this NAV is for, as `navTarget` gives it; the leader signs it. */
  epoch: bigint;
  expires: bigint;
  leaderSignature: bigint[];
  poolKey: bigint;
}

export interface DisclosureRequest {
  vault: bigint;
  /** The proven epoch whose holdings the leader wants to disclose; the leader signs it. */
  epoch: bigint;
  expires: bigint;
  leaderSignature: bigint[];
}

export interface AutoNavRequest {
  vault: bigint;
  /** When the consent ends; the leader signs it. */
  expires: bigint;
  leaderSignature: bigint[];
  poolKey: bigint;
}

export interface HubConfig {
  chainId: string;
  dataDir: string;
  /** Where saved state lives; files in `dataDir` unless MongoDB is configured. */
  stores?: StoreFactory;
  maxApprovalLife: bigint;
  /** Longest a leader's automatic NAV consent may last. */
  maxAutoNavLife: bigint;
  /**
   * DEMO: the test price feed (a stand-in for Pragma that anyone may update) and its pairs. The
   * guardian keeps these prices from going stale for vaults that use it, as `prices` in the deploy
   * script does by hand. Zero turns this off.
   */
  testPragma?: bigint;
  testPricePairs?: bigint[];
  guards: ServerGuards;
}

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}

/**
 * The hosted guardian for every vault the factory creates. It co-signs a vault's pool actions
 * only when that vault's leader signed the same approval, the actions have the shape the vault
 * accepts, and, for trades, the guards pass. The vault checks everything again on chain.
 *
 * DEMO: it also posts NAVs through the factory's demo verifier, computing them with the same
 * `NavReporter` program the STARK proof will run. Leaders send their pool key and note list for
 * that, which the real prover would keep private; on the test pool the key is public anyway.
 */
export class GuardianHub {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly chain: ChainReader,
    private readonly signer: GuardianSigner,
    private readonly account: Account,
    private readonly config: HubConfig,
  ) {}

  async approve(req: ApproveRequest) {
    const info = await this.chain.vault(req.vault);
    const now = BigInt(await this.chain.now());
    if (req.expires <= now || req.expires > now + this.config.maxApprovalLife)
      throw new RequestError("approval expiry out of range");

    const pub = await this.chain.publicKey(info.pool, info.vault);
    const actions = this.build(info, pub, req);
    const actionsHash = hashActions(actions);
    await this.assertLeader(info, actionsHash, req.expires, req.leaderSignature);

    let guardianSignature: bigint[];
    if (req.proposal.kind === "trade") {
      if (req.poolKey === undefined || !req.notes) throw new RequestError("trades need the pool key and notes");
      if (pub === 0n) throw new RequestError("vault is not registered with the pool");
      const p = req.proposal;
      const proposal: TradeProposal = {
        ...p,
        vault: info.vault,
        vaultPublicKey: pub,
        anonymizer: info.anonymizer,
        note: { ...p.note, channelKey: channelKey(info.vault, req.poolKey, info.vault, pub) },
        expires: req.expires,
      };
      const state = await this.chain.state(info, req.poolKey, req.notes);
      const result = await this.service(info, async () => state).approveTrade(proposal);
      if (!result.ok || !result.approval) throw new RequestError(result.reasons.join("; "));
      if (result.approval.actionsHash !== actionsHash) throw new RequestError("trade did not match");
      guardianSignature = result.approval.guardianSignature;
    } else {
      guardianSignature = this.signer.approve(info.vault, actionsHash, req.expires);
    }
    return {
      actions: serializeActions(actions),
      actionsHash,
      guardianSignature,
      signature: jointSignature(req.expires, req.leaderSignature, guardianSignature),
    };
  }

  /** The epoch the next NAV is for: the latest snapshot if it is still unproven, else a new one. */
  async navTarget(vault: bigint): Promise<{ epoch: bigint; needsSnapshot: boolean }> {
    await this.chain.vault(vault);
    return navTarget(this.chain, vault);
  }

  /** DEMO ONLY: snapshot if needed, compute the NAV with the reporter, and submit it. */
  async postNav(req: NavRequest) {
    const info = await this.chain.vault(req.vault);
    const now = BigInt(await this.chain.now());
    if (req.expires <= now || req.expires > now + this.config.maxApprovalLife)
      throw new RequestError("approval expiry out of range");
    const target = await navTarget(this.chain, info.vault);
    if (req.epoch !== target.epoch) throw new RequestError(`NAV is for epoch ${target.epoch}`);
    await this.assertLeader(info, navMessage(info.vault, req.epoch), req.expires, req.leaderSignature);
    if ((await this.chain.publicKey(info.pool, info.vault)) !== derivePublicKey(req.poolKey))
      throw new RequestError("not the vault's pool key");

    return this.serial(async () => {
      // Checked again in line, in case an automatic NAV landed while this request waited.
      const now = await navTarget(this.chain, info.vault);
      if (now.epoch !== req.epoch) throw new RequestError(`NAV is for epoch ${now.epoch}; try again`);
      return this.proveNav(info, req.epoch, now.needsSnapshot, req.poolKey);
    });
  }

  /**
   * DEMO: the leader's one-time consent for automatic NAVs. The leader signs the vault and an
   * expiry; until then the guardian keeps the pool key and posts a fresh NAV before the last one
   * gets too old, finding the vault's notes in the pool itself.
   */
  async enableAutoNav(req: AutoNavRequest) {
    const info = await this.chain.vault(req.vault);
    const now = BigInt(await this.chain.now());
    if (req.expires <= now || req.expires > now + this.config.maxAutoNavLife)
      throw new RequestError("consent expiry out of range");
    await this.assertLeader(info, autoNavMessage(info.vault), req.expires, req.leaderSignature);
    if ((await this.chain.publicKey(info.pool, info.vault)) !== derivePublicKey(req.poolKey))
      throw new RequestError("not the vault's pool key");
    const store = this.autoNavStore();
    const state = await store.load();
    state.vaults["0x" + info.vault.toString(16)] = { poolKey: req.poolKey, until: req.expires };
    await store.save(state);
    const fresh = await this.keepFresh(info.vault).catch((e: Error) => ({ error: e.message }));
    return { vault: info.vault, until: req.expires, fresh };
  }

  /** Vaults with automatic NAVs on, and until when. */
  async autoNavVaults() {
    const state = await this.autoNavStore().load();
    return Object.entries(state.vaults).map(([vault, v]) => ({ vault, until: v.until }));
  }

  /**
   * Posts a NAV for a vault with automatic NAVs on once its latest NAV is past half its allowed
   * age, or when it has none. Safe to call as often as you like.
   */
  async keepFresh(vault: bigint): Promise<{ posted: bigint[]; reason: string }> {
    // One guardian action at a time: the timer and a leader's consent can ask at once, and both
    // must see the other's NAV before deciding to post.
    return this.serial(() => this.keepFreshNow(vault));
  }

  private async keepFreshNow(vault: bigint): Promise<{ posted: bigint[]; reason: string }> {
    const entry = (await this.autoNavStore().load()).vaults["0x" + vault.toString(16)];
    if (!entry) return { posted: [], reason: "automatic NAVs are off" };
    const info = await this.chain.vault(vault);
    await this.refreshTestPrices(info);
    const posted: bigint[] = [];
    // At most two rounds: an old unproven snapshot first, then a fresh one.
    for (let round = 0; round < 2; round++) {
      const now = BigInt(await this.chain.now());
      if (now >= entry.until) return { posted, reason: "the leader's consent has ended" };
      const [count] = await this.chain.call(vault, "checkpoint_count");
      if (count! > 0n) {
        const provenAt = (await this.chain.call(vault, "latest_checkpoint"))[1]!;
        if (now < provenAt + info.guards.maxNavAge / 2n) return { posted, reason: "NAV is fresh" };
      }
      const target = await navTarget(this.chain, vault);
      if (target.needsSnapshot) {
        const snap = await this.chain.call(vault, "latest_snapshot");
        if (snap[0] !== 0n && now < snap[1]! + info.guards.minEpochInterval)
          return { posted, reason: "too soon for a new snapshot" };
      }
      const res = await this.proveNav(info, target.epoch, target.needsSnapshot, entry.poolKey);
      posted.push(res.epoch);
    }
    return { posted, reason: "posted" };
  }

  /** Checks every vault with automatic NAVs on; one failing never stops the others. */
  async keepAllFresh() {
    for (const { vault } of await this.autoNavVaults()) {
      try {
        const r = await this.keepFresh(BigInt(vault));
        if (r.posted.length) console.log(`auto NAV ${vault}: posted epoch ${r.posted.join(", ")}`);
      } catch (e) {
        console.error(`auto NAV ${vault} failed: ${(e as Error).message}`);
      }
    }
  }

  /** DEMO: re-posts the test feed's prices with a fresh time once they are half way to stale. */
  private async refreshTestPrices(info: VaultInfo) {
    const pragma = this.config.testPragma ?? 0n;
    if (pragma === 0n) return;
    const [feed, maxStaleness] = await this.chain.call(info.vault, "oracle");
    if (feed !== pragma) return;
    const now = BigInt(await this.chain.now());
    const calls: ReturnType<typeof call>[] = [];
    for (const pair of this.config.testPricePairs ?? []) {
      const [price, decimals, updated, sources] = await this.chain.call(pragma, "get_data_median", [0n, pair]);
      if (price === 0n || now < updated! + maxStaleness! / 2n) continue;
      calls.push(call(pragma, "set_response", [pair, price!, decimals!, now, sources!, 1n]));
    }
    if (calls.length) {
      await this.send(calls);
      console.log(`refreshed ${calls.length} test prices`);
    }
  }

  /**
   * DEMO: the holdings disclosure the guardian saved when it posted this epoch's NAV, for the
   * vault's leader only. The leader hands it to an auditor, who checks it against the commitment
   * in the proven NAV. Epochs posted before disclosures were saved have none.
   */
  async disclosure(req: DisclosureRequest): Promise<HoldingsDisclosure> {
    const info = await this.chain.vault(req.vault);
    const now = BigInt(await this.chain.now());
    if (req.expires <= now || req.expires > now + this.config.maxApprovalLife)
      throw new RequestError("approval expiry out of range");
    await this.assertLeader(info, disclosureMessage(info.vault, req.epoch), req.expires, req.leaderSignature);
    const saved = (await this.disclosureStore().load()).vaults["0x" + info.vault.toString(16)]?.[req.epoch.toString()];
    if (!saved) throw new RequestError(`no saved disclosure for epoch ${req.epoch}`, 404);
    return saved;
  }

  private disclosureStore() {
    return this.stores<DisclosureState>("disclosures", { vaults: {} });
  }

  private get stores(): StoreFactory {
    return this.config.stores ?? fileStores(this.config.dataDir);
  }

  private autoNavStore() {
    return this.stores<AutoNavState>("auto-nav", { vaults: {} });
  }

  /**
   * Snapshot if needed, compute the NAV with the reporter, and submit it. The guardian always finds
   * the vault's unspent notes in the pool itself, at the snapshot's block, so the NAV counts what
   * the vault holds in the pool and no caller can leave a note out. The holdings salt comes from
   * the pool key, and the disclosure that opens the commitment is saved for the leader.
   */
  private async proveNav(info: VaultInfo, epoch: bigint, needsSnapshot: boolean, poolKey: bigint) {
    const holdingsSalt = holdingsSaltFor(poolKey, info.vault, epoch);
    const txs: Record<string, string> = {};
    if (needsSnapshot) txs.snapshot = await this.send([call(info.vault, "snapshot", [])]);
    const snap = await this.chain.call(info.vault, "latest_snapshot");
    if (snap[0] !== epoch) throw new RequestError("snapshot epoch moved");
    const block = Number(snap[2]);
    const tokens = await this.chain.snapshotTokens(info.vault, epoch, block);
    if (tokensHash(tokens) !== snap[5]) throw new RequestError("could not rebuild the snapshot");

    const pub = derivePublicKey(poolKey);
    const ck = channelKey(info.vault, poolKey, info.vault, pub);
    const refs = await this.chain.unspentNotes(info, poolKey, tokens.map((t) => t.token), block);
    const notes = refs.map((n) => {
      const tokenIndex = tokens.findIndex((t) => t.token === n.token);
      if (tokenIndex < 0) throw new RequestError("note token not tracked");
      return { sender: info.vault, channelKey: ck, tokenIndex, index: n.index, amount: 0n };
    });
    const input: NavReportInput = {
      vault: info.vault,
      ownerPrivateKey: poolKey,
      tokens,
      notes,
      holdingsSalt,
    };
    let calldata: bigint[];
    try {
      calldata = serializeNavReportInput(input).map(BigInt);
    } catch (e) {
      throw new RequestError((e as Error).message);
    }
    // The reporter reads the pool at the snapshot's block, as the proof will.
    const raw = await this.chain
      .call(info.navReporter, "compute_nav", calldata, block)
      .catch(() => this.chain.call(info.navReporter, "compute_nav", calldata));
    const output = raw.slice(1);
    if (output.length !== 7 || output[0] !== info.vault || output[1] !== epoch)
      throw new RequestError("reporter returned an unexpected output");
    // Rebuild the per-token holdings the reporter committed to, and check them against its output
    // before posting, so the saved disclosure is sure to open the on-chain commitment.
    const totals = tokens.map((t) => t.vaultBalance);
    for (const { note, amount } of await this.chain.noteAmounts(info, poolKey, refs, block)) {
      const i = tokens.findIndex((t) => t.token === note.token);
      totals[i] = totals[i]! + amount;
    }
    const holdings = tokens.map((t, i) => ({ token: t.token, amount: totals[i]! }));
    if (holdingsCommitment(holdings, holdingsSalt) !== output[5])
      throw new RequestError("holdings did not match the reporter's commitment");
    const disclosure = makeDisclosure(info.vault, epoch, holdings, holdingsSalt);
    // Saved before posting, so a restart right after the NAV lands never loses it. A later post for
    // the same epoch replaces it.
    const store = this.disclosureStore();
    const saved = await store.load();
    (saved.vaults["0x" + info.vault.toString(16)] ||= {})[epoch.toString()] = disclosure;
    await store.save(saved);

    const report = [epoch, output[3]!, output[4]!, output[5]!];
    txs.submitNav = await this.send([call(info.vault, "submit_nav", report)]);
    return {
      epoch,
      nav: output[3]! + (output[4]! << 128n),
      holdingsCommitment: output[5]!,
      transactions: txs,
      disclosure,
    };
}

  private build(info: VaultInfo, pub: bigint, req: ApproveRequest): ClientAction[] {
    const p = req.proposal;
    const vault = info.vault;
    const tracked = (t: bigint) => {
      if (!info.tokens.includes(t)) throw new RequestError("token not allowed in this vault");
    };
    switch (p.kind) {
      case "register":
        if (pub !== 0n) throw new RequestError("vault already registered");
        return [
          { kind: "SetViewingKey", random: p.random },
          { kind: "OpenChannel", recipient: vault, index: 0, random: p.random, salt: p.salt },
        ];
      case "shield":
        tracked(p.token);
        if (pub === 0n) throw new RequestError("register the vault first");
        return [
          { kind: "Deposit", token: p.token, amount: p.amount },
          { kind: "CreateEncNote", recipient: vault, recipientPublicKey: pub, token: p.token, amount: p.amount, index: p.index, salt: p.salt },
        ];
      case "unshield": {
        tracked(p.note.token);
        if (req.poolKey === undefined) throw new RequestError("unshield needs the pool key");
        if (p.amount <= 0n || p.amount > p.note.amount) throw new RequestError("bad unshield amount");
        const ck = channelKey(vault, req.poolKey, vault, pub);
        const actions: ClientAction[] = [
          { kind: "UseNote", channelKey: ck, token: p.note.token, index: p.note.index },
          { kind: "Withdraw", to: vault, token: p.note.token, amount: p.amount, random: p.random },
        ];
        if (p.note.amount > p.amount)
          actions.push({ kind: "CreateEncNote", recipient: vault, recipientPublicKey: pub, token: p.note.token, amount: p.note.amount - p.amount, index: p.changeIndex, salt: p.changeSalt });
        return actions;
      }
      case "trade": {
        if (req.poolKey === undefined) throw new RequestError("trades need the pool key");
        const ck = channelKey(vault, req.poolKey, vault, pub);
        const calls: Call[] = guardedCalls(info.tradeGuard, p.note.token, p.tokenOut, p.minOut, p.route);
        return tradeActions({ ...p, vault, vaultPublicKey: pub, anonymizer: info.anonymizer, note: { ...p.note, channelKey: ck }, calls });
      }
    }
  }

  private async assertLeader(info: VaultInfo, actions: bigint, expires: bigint, sig: bigint[]) {
    const hash = approvalHash(this.config.chainId, info.leader, info.vault, actions, expires);
    if (!(await this.chain.signedBy(info.leader, hash, sig)))
      throw new RequestError("not signed by the vault's leader", 401);
  }

  private service(info: VaultInfo, readState: StrategyService["readState"]) {
    const store = this.stores<ServiceState>(`trades-0x${info.vault.toString(16)}`, { trades: [] });
    return new StrategyService(
      {
        vault: info.vault,
        anonymizer: info.anonymizer,
        tradeGuard: info.tradeGuard,
        routers: new Set(info.routers),
        maxApprovalLife: this.config.maxApprovalLife,
      },
      new GuardEngine(info.guards, this.config.guards),
      this.signer,
      store,
      readState,
    );
  }

  private async send(calls: { contractAddress: string; entrypoint: string; calldata: string[] }[]) {
    const { transaction_hash } = await this.account.execute(calls);
    const receipt = await this.chain.provider.waitForTransaction(transaction_hash, { retryInterval: 3000 });
    const r = receipt as { execution_status?: string; revert_reason?: string };
    if (r.execution_status && r.execution_status !== "SUCCEEDED")
      throw new RequestError(`transaction reverted: ${r.revert_reason ?? "no reason"}`);
    return transaction_hash;
  }

  /** One guardian transaction at a time, so nonces never clash. */
  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}

/** What the leader signs to ask for the NAV of `epoch`. */
export const navMessage = (vault: bigint, epoch: bigint) => poseidon([NAV_TAG, vault, epoch]);

/** What the leader signs to turn on automatic NAVs for a vault. */
export const autoNavMessage = (vault: bigint) => poseidon([AUTO_NAV_TAG, vault]);

/** What a leader signs to fetch one epoch's saved holdings disclosure. */
export const disclosureMessage = (vault: bigint, epoch: bigint) => poseidon([DISCLOSE_TAG, vault, epoch]);

export async function navTarget(chain: ChainReader, vault: bigint) {
  const snap = await chain.call(vault, "latest_snapshot");
  const epoch = snap[0]!;
  const [count] = await chain.call(vault, "checkpoint_count");
  let proven = 0n;
  if (count! > 0n) proven = (await chain.call(vault, "latest_checkpoint"))[0]!;
  if (epoch !== 0n && proven < epoch) return { epoch, needsSnapshot: false };
  return { epoch: epoch + 1n, needsSnapshot: true };
}

const call = (to: bigint, entrypoint: string, calldata: bigint[]) => ({
  contractAddress: "0x" + to.toString(16),
  entrypoint,
  calldata: calldata.map((v) => "0x" + v.toString(16)),
});
