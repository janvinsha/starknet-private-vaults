import { CallData, type Call } from "starknet";

/**
 * A Sepolia account whose key stays on the local dev server, for demos when no browser wallet
 * works. The browser sends the calls to `/api/test-account`; the server checks them against the
 * deployment, signs and returns the transaction hash. The key never reaches the page.
 */

export const TEST_ACCOUNT_ROUTE = "/api/test-account";

export type TestAccountInfo = { enabled: true; address: string } | { enabled: false; reason: string };

/** Calldata as plain strings, the shape the server route accepts. */
export type WireCall = { contractAddress: string; entrypoint: string; calldata: string[] };

export function toWireCall(call: Call): WireCall {
  return {
    contractAddress: call.contractAddress,
    entrypoint: call.entrypoint,
    calldata: CallData.toCalldata(call.calldata ?? []),
  };
}

export async function fetchTestAccount(fetcher: typeof fetch = fetch): Promise<TestAccountInfo> {
  try {
    const response = await fetcher(TEST_ACCOUNT_ROUTE, { cache: "no-store" });
    if (!response.ok) return { enabled: false, reason: "The local test account route is not available." };
    return (await response.json()) as TestAccountInfo;
  } catch {
    return { enabled: false, reason: "The local test account route is not available." };
  }
}

export class TestAccount {
  constructor(
    readonly address: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async execute(calls: Call | Call[]): Promise<{ transaction_hash: string }> {
    const list = Array.isArray(calls) ? calls : [calls];
    const response = await this.fetcher(TEST_ACCOUNT_ROUTE, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ calls: list.map(toWireCall) }),
    });
    const body = (await response.json().catch(() => ({}))) as { transactionHash?: string; error?: string };
    if (!response.ok || !body.transactionHash) {
      throw new Error(body.error ?? `The test account could not send the transaction (${response.status}).`);
    }
    return { transaction_hash: body.transactionHash };
  }
}
