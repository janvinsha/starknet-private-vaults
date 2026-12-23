import { createServer, type IncomingMessage, type Server } from "node:http";
import {
  RequestError,
  type ApproveRequest,
  type AutoNavRequest,
  type DisclosureRequest,
  type GuardianHub,
  type NavRequest,
  type Proposal,
} from "./hub.js";
import type { TradeProposal } from "./service.js";
import type { NoteRef } from "./vaults.js";

const MAX_BODY = 32 * 1024;

/**
 * The guardian API. There is no API token: every request must carry the vault leader's own
 * signature over what it asks for, and the guardian checks it on chain, so only a vault's leader
 * can get anything signed or posted for that vault.
 *
 *   GET  /health              liveness, for Railway
 *   GET  /info                guardian address and factory
 *   GET  /v1/nav-target/:vault  the epoch the next NAV is for
 *   POST /v1/approve          co-sign one pool transaction
 *   POST /v1/nav              DEMO: post the next NAV through the demo verifier
 *   POST /v1/auto-nav         DEMO: the leader turns on automatic NAVs for a vault
 *   GET  /v1/auto-nav         vaults with automatic NAVs on
 *   POST /v1/disclosure       DEMO: the leader fetches one epoch's saved holdings disclosure
 */
export function createApi(hub: GuardianHub, publicInfo: Record<string, unknown>): Server {
  return createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "content-type",
      });
      res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? "0x" + v.toString(16) : v)));
    };
    try {
      const url = new URL(req.url ?? "/", "http://guardian");
      if (req.method === "OPTIONS") return send(204, {});
      if (req.method === "GET" && url.pathname === "/health") return send(200, { ok: true });
      if (req.method === "GET" && url.pathname === "/info") return send(200, publicInfo);
      const target = url.pathname.match(/^\/v1\/nav-target\/(0x[0-9a-fA-F]+)$/);
      if (req.method === "GET" && target) return send(200, await hub.navTarget(BigInt(target[1]!)));
      if (req.method === "POST" && url.pathname === "/v1/approve")
        return send(200, await hub.approve(parseApprove(JSON.parse(await readBody(req)))));
      if (req.method === "POST" && url.pathname === "/v1/nav")
        return send(200, await hub.postNav(parseNav(JSON.parse(await readBody(req)))));
      if (req.method === "POST" && url.pathname === "/v1/auto-nav")
        return send(200, await hub.enableAutoNav(parseAutoNav(JSON.parse(await readBody(req)))));
      if (req.method === "GET" && url.pathname === "/v1/auto-nav") return send(200, await hub.autoNavVaults());
      if (req.method === "POST" && url.pathname === "/v1/disclosure")
        return send(200, await hub.disclosure(parseDisclosureRequest(JSON.parse(await readBody(req)))));
      send(404, { error: "not found" });
    } catch (error) {
      if (error instanceof RequestError) return send(error.status, { error: error.message });
      const message = error instanceof Error ? error.message : "bad request";
      console.error(message);
      send(400, { error: message });
    }
  });
}

const big = (v: unknown, name: string): bigint => {
  if (typeof v !== "string" || v.length === 0) throw new RequestError(`missing ${name}`, 400);
  try {
    return BigInt(v);
  } catch {
    throw new RequestError(`bad ${name}`, 400);
  }
};
const int = (v: unknown, name: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new RequestError(`bad ${name}`, 400);
  return v;
};
const bigs = (v: unknown, name: string): bigint[] => {
  if (!Array.isArray(v) || v.length > 64) throw new RequestError(`bad ${name}`, 400);
  return v.map((x, i) => big(x, `${name}[${i}]`));
};
const obj = (v: unknown, name: string): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new RequestError(`missing ${name}`, 400);
  return v as Record<string, unknown>;
};
const notesOf = (v: unknown): NoteRef[] => {
  if (!Array.isArray(v) || v.length > 64) throw new RequestError("bad notes", 400);
  return v.map((n, i) => {
    const o = obj(n, `notes[${i}]`);
    return { token: big(o.token, `notes[${i}].token`), index: int(o.index, `notes[${i}].index`) };
  });
};
const noteWithAmount = (v: unknown) => {
  const o = obj(v, "note");
  return { token: big(o.token, "note.token"), index: int(o.index, "note.index"), amount: big(o.amount, "note.amount") };
};
const routeOf = (v: unknown) => {
  if (!Array.isArray(v) || v.length > 8) throw new RequestError("bad route", 400);
  return v.map((c, i) => {
    const o = obj(c, `route[${i}]`);
    return { to: big(o.to, `route[${i}].to`), selector: big(o.selector, `route[${i}].selector`), calldata: bigs(o.calldata, `route[${i}].calldata`) };
  });
};

export function parseProposalBody(body: Record<string, unknown>): Proposal {
  switch (body.kind) {
    case "register":
      return { kind: "register", random: big(body.random, "random"), salt: big(body.salt, "salt") };
    case "shield":
      return {
        kind: "shield",
        token: big(body.token, "token"),
        amount: big(body.amount, "amount"),
        index: int(body.index, "index"),
        salt: big(body.salt, "salt"),
      };
    case "unshield":
      return {
        kind: "unshield",
        note: noteWithAmount(body.note),
        amount: big(body.amount, "amount"),
        changeIndex: int(body.changeIndex, "changeIndex"),
        changeSalt: big(body.changeSalt, "changeSalt"),
        random: big(body.random, "random"),
      };
    case "trade":
      return {
        kind: "trade",
        dapp: big(body.dapp, "dapp"),
        nonce: big(body.nonce, "nonce"),
        shadow: big(body.shadow, "shadow"),
        note: noteWithAmount(body.note),
        amountIn: big(body.amountIn, "amountIn"),
        tokenOut: big(body.tokenOut, "tokenOut"),
        outNoteId: big(body.outNoteId, "outNoteId"),
        outIndex: int(body.outIndex, "outIndex"),
        changeIndex: int(body.changeIndex, "changeIndex"),
        changeSalt: big(body.changeSalt, "changeSalt"),
        random: big(body.random, "random"),
        minOut: big(body.minOut, "minOut"),
        route: routeOf(body.route),
      };
    default:
      throw new RequestError("unknown proposal kind", 400);
  }
}

export function parseApprove(body: Record<string, unknown>): ApproveRequest {
  return {
    vault: big(body.vault, "vault"),
    expires: big(body.expires, "expires"),
    leaderSignature: bigs(body.leaderSignature, "leaderSignature"),
    proposal: parseProposalBody(obj(body.proposal, "proposal")),
    poolKey: body.poolKey === undefined ? undefined : big(body.poolKey, "poolKey"),
    notes: body.notes === undefined ? undefined : notesOf(body.notes),
  };
}

export function parseNav(body: Record<string, unknown>): NavRequest {
  return {
    vault: big(body.vault, "vault"),
    epoch: big(body.epoch, "epoch"),
    expires: big(body.expires, "expires"),
    leaderSignature: bigs(body.leaderSignature, "leaderSignature"),
    poolKey: big(body.poolKey, "poolKey"),
  };
}

export function parseDisclosureRequest(body: Record<string, unknown>): DisclosureRequest {
  return {
    vault: big(body.vault, "vault"),
    epoch: big(body.epoch, "epoch"),
    expires: big(body.expires, "expires"),
    leaderSignature: bigs(body.leaderSignature, "leaderSignature"),
  };
}

export function parseAutoNav(body: Record<string, unknown>): AutoNavRequest {
  return {
    vault: big(body.vault, "vault"),
    expires: big(body.expires, "expires"),
    leaderSignature: bigs(body.leaderSignature, "leaderSignature"),
    poolKey: big(body.poolKey, "poolKey"),
  };
}

/** Reads a full trade proposal (used by tests and local tools). */
export function parseProposal(body: Record<string, unknown>): TradeProposal {
  const note = obj(body.note, "note");
  return {
    vault: big(body.vault, "vault"),
    vaultPublicKey: big(body.vaultPublicKey, "vaultPublicKey"),
    anonymizer: big(body.anonymizer, "anonymizer"),
    dapp: big(body.dapp, "dapp"),
    nonce: big(body.nonce, "nonce"),
    shadow: big(body.shadow, "shadow"),
    note: {
      channelKey: big(note.channelKey, "note.channelKey"),
      token: big(note.token, "note.token"),
      index: int(note.index, "note.index"),
      amount: big(note.amount, "note.amount"),
    },
    amountIn: big(body.amountIn, "amountIn"),
    tokenOut: big(body.tokenOut, "tokenOut"),
    outNoteId: big(body.outNoteId, "outNoteId"),
    outIndex: int(body.outIndex, "outIndex"),
    changeIndex: int(body.changeIndex, "changeIndex"),
    changeSalt: big(body.changeSalt, "changeSalt"),
    random: big(body.random, "random"),
    minOut: big(body.minOut, "minOut"),
    expires: big(body.expires, "expires"),
    route: routeOf(body.route),
  };
}

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new RequestError("body too large", 413);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}
