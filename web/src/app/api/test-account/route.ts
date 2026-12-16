import { Account, RpcProvider } from "starknet";

import { readConfig } from "@/lib/config";
import { describeError } from "@/lib/errors";
import { loadTestAccountSecret } from "@/lib/server/test-account-secret";
import { checkCalls, isSameOrigin } from "@/lib/test-account-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function rpcUrl(): string | null {
  const server = process.env.STARKNET_RPC_URL?.trim();
  if (server) return server;
  const config = readConfig();
  return config.ok ? config.config.rpcUrl : null;
}

export async function GET() {
  const result = loadTestAccountSecret();
  if (!result.ok) return Response.json({ enabled: false, reason: result.reason });
  return Response.json({ enabled: true, address: result.secret.address });
}

export async function POST(request: Request) {
  if (!isSameOrigin(request.headers)) {
    return Response.json({ error: "Requests must come from this app." }, { status: 403 });
  }
  const result = loadTestAccountSecret();
  if (!result.ok) return Response.json({ error: result.reason }, { status: 404 });

  const body: unknown = await request.json().catch(() => null);
  const policy = checkCalls(body, result.secret.address);
  if (!policy.ok) return Response.json({ error: policy.error }, { status: 400 });

  const config = readConfig();
  const url = rpcUrl();
  if (!config.ok || !url) return Response.json({ error: "The app is not configured." }, { status: 500 });

  try {
    const provider = new RpcProvider({ nodeUrl: url });
    const chainId = await provider.getChainId();
    if (BigInt(chainId) !== BigInt(config.config.chainId)) {
      return Response.json({ error: `The RPC is not on ${config.config.network}.` }, { status: 400 });
    }
    const account = new Account({
      provider,
      address: result.secret.address,
      signer: result.secret.privateKey,
    });
    const { transaction_hash } = await account.execute(policy.calls);
    return Response.json({ transactionHash: transaction_hash });
  } catch (cause) {
    return Response.json({ error: describeError(cause) }, { status: 502 });
  }
}
