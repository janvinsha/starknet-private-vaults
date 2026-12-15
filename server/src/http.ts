import { createServer, type IncomingMessage, type Server } from "node:http";
import type { StrategyService } from "./service.js";

const MAX_BODY = 16 * 1024;

/**
 * Minimal API. Put it behind authentication: anyone who can call /trades/cosign can ask for
 * the guardian's signature, though the guards still decide.
 */
export function createApi(service: StrategyService, publicInfo: Record<string, unknown>): Server {
  return createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    };
    try {
      if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
      if (req.method === "GET" && req.url === "/info") return send(200, publicInfo);
      if (req.method === "POST" && req.url === "/trades/cosign") {
        const body = JSON.parse(await readBody(req)) as Record<string, string>;
        const result = await service.cosignTrade(
          {
            tokenIn: need(body, "tokenIn"),
            tokenOut: need(body, "tokenOut"),
            amountIn: BigInt(need(body, "amountIn")),
            minAmountOut: BigInt(need(body, "minAmountOut")),
          },
          BigInt(need(body, "noteId")),
          BigInt(need(body, "transactionHash")),
        );
        return send(result.ok ? 200 : 422, result);
      }
      send(404, { error: "not found" });
    } catch (error) {
      send(400, { error: error instanceof Error ? error.message : "bad request" });
    }
  });
}

function need(body: Record<string, string>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || value.length === 0) throw new Error(`missing ${key}`);
  return value;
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
