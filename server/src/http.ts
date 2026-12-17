import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { StrategyService, TradeProposal } from "./service.js";

const MAX_BODY = 32 * 1024;

/**
 * The guardian API. `/trades/approve` needs the bearer token: the guards still decide, but only
 * the leader's app should be able to ask.
 */
export function createApi(
  service: StrategyService,
  publicInfo: Record<string, unknown>,
  apiToken: string,
): Server {
  return createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? "0x" + v.toString(16) : v)));
    };
    try {
      if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
      if (req.method === "GET" && req.url === "/info") return send(200, publicInfo);
      if (req.method === "POST" && req.url === "/trades/approve") {
        if (!authorized(req.headers.authorization, apiToken)) return send(401, { error: "unauthorized" });
        const result = await service.approveTrade(parseProposal(JSON.parse(await readBody(req))));
        return send(result.ok ? 200 : 422, result);
      }
      send(404, { error: "not found" });
    } catch (error) {
      send(400, { error: error instanceof Error ? error.message : "bad request" });
    }
  });
}

function authorized(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const big = (v: unknown, name: string): bigint => {
  if (typeof v !== "string" || v.length === 0) throw new Error(`missing ${name}`);
  return BigInt(v);
};
const int = (v: unknown, name: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new Error(`bad ${name}`);
  return v;
};

/** Reads a proposal whose numbers are decimal or 0x strings and whose indexes are integers. */
export function parseProposal(body: Record<string, unknown>): TradeProposal {
  const note = body.note as Record<string, unknown> | undefined;
  if (!note) throw new Error("missing note");
  const route = body.route;
  if (!Array.isArray(route)) throw new Error("missing route");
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
    route: route.map((c: Record<string, unknown>, i) => {
      if (!Array.isArray(c.calldata)) throw new Error(`bad route[${i}]`);
      return {
        to: big(c.to, `route[${i}].to`),
        selector: big(c.selector, `route[${i}].selector`),
        calldata: c.calldata.map((x: unknown) => big(x, `route[${i}].calldata`)),
      };
    }),
  };
}

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}
