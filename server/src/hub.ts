import { join } from "node:path";
import { type Account } from "starknet";
import { guardedCalls, hashActions, serializeActions, tradeActions, type Call, type ClientAction } from "./actions.js";
import { approvalHash } from "./approval.js";
import { GuardEngine } from "./guards.js";
import {
  channelKey,
  derivePublicKey,
  poseidon,
  shortStringFelt,
  serializeNavReportInput,
  tokensHash,
  type NavReportInput,
} from "./nav.js";
import { StrategyService, type ServiceState, type TradeProposal } from "./service.js";
import { GuardianSigner, jointSignature } from "./signer.js";
import { JsonStore } from "./store.js";
import type { ServerGuards } from "./types.js";
import { ChainReader, type NoteRef, type VaultInfo } from "./vaults.js";

const NAV_TAG = shortStringFelt("VF_NAV");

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
  notes: NoteRef[];
  holdingsSalt: bigint;
}

export interface HubConfig {
  chainId: string;
  dataDir: string;
  maxApprovalLife: bigint;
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
      const txs: Record<string, string> = {};
      if (target.needsSnapshot) txs.snapshot = await this.send([call(info.vault, "snapshot", [])]);
      const snap = await this.chain.call(info.vault, "latest_snapshot");
      if (snap[0] !== req.epoch) throw new RequestError("snapshot epoch moved");
      const block = Number(snap[2]);
      const tokens = await this.chain.snapshotTokens(info.vault, req.epoch, block);
      if (tokensHash(tokens) !== snap[5]) throw new RequestError("could not rebuild the snapshot");

      const pub = derivePublicKey(req.poolKey);
      const ck = channelKey(info.vault, req.poolKey, info.vault, pub);
      const notes = req.notes.map((n) => {
        const tokenIndex = tokens.findIndex((t) => t.token === n.token);
        if (tokenIndex < 0) throw new RequestError("note token not tracked");
        return { sender: info.vault, channelKey: ck, tokenIndex, index: n.index, amount: 0n };
      });
      const input: NavReportInput = {
        vault: info.vault,
        ownerPrivateKey: req.poolKey,
        tokens,
        notes,
        holdingsSalt: req.holdingsSalt,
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
      if (output.length !== 7 || output[0] !== info.vault || output[1] !== req.epoch)
        throw new RequestError("reporter returned an unexpected output");
      const report = [req.epoch, output[3]!, output[4]!, output[5]!];
      txs.submitNav = await this.send([call(info.vault, "submit_nav", report)]);
      return {
        epoch: req.epoch,
        nav: output[3]! + (output[4]! << 128n),
        holdingsCommitment: output[5]!,
        transactions: txs,
      };
    });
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
    const store = new JsonStore<ServiceState>(
      join(this.config.dataDir, `trades-0x${info.vault.toString(16)}.json`),
      { trades: [] },
    );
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
