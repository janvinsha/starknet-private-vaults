import { hash } from "starknet";
import { actionsHash } from "./approval.js";

/**
 * The STRK20 pool's client actions, serialized exactly as Cairo Serde writes them, so the hash
 * the leader and the guardian sign is the hash the vault recomputes from the call. The variant
 * order matches `src/strk20/actions.cairo`; `test/actions.test.ts` and
 * `tests/test_strk20_vectors.cairo` check one trade's hash on both sides.
 */
export type ClientAction =
  | { kind: "SetViewingKey"; random: bigint }
  | { kind: "OpenChannel"; recipient: bigint; index: number; random: bigint; salt: bigint }
  | {
      kind: "OpenSubchannel";
      recipient: bigint;
      recipientPublicKey: bigint;
      channelKey: bigint;
      index: number;
      token: bigint;
      salt: bigint;
    }
  | {
      kind: "CreateEncNote";
      recipient: bigint;
      recipientPublicKey: bigint;
      token: bigint;
      amount: bigint;
      index: number;
      salt: bigint;
    }
  | {
      kind: "CreateOpenNote";
      recipient: bigint;
      recipientPublicKey: bigint;
      token: bigint;
      index: number;
      random: bigint;
    }
  | { kind: "Deposit"; token: bigint; amount: bigint }
  | { kind: "UseNote"; channelKey: bigint; token: bigint; index: number }
  | { kind: "Withdraw"; to: bigint; token: bigint; amount: bigint; random: bigint }
  | { kind: "InvokeExternal"; contract: bigint; calldata: bigint[] }
  | { kind: "ComputeAndInvoke"; contract: bigint; computeData: bigint[]; invokeData: bigint[] };

const VARIANTS = [
  "SetViewingKey",
  "OpenChannel",
  "OpenSubchannel",
  "CreateEncNote",
  "CreateOpenNote",
  "Deposit",
  "UseNote",
  "Withdraw",
  "InvokeExternal",
  "ComputeAndInvoke",
] as const;

const U128_MAX = (1n << 128n) - 1n;
const U32_MAX = 2 ** 32 - 1;

function u128(value: bigint): bigint {
  if (value < 0n || value > U128_MAX) throw new Error("amount does not fit in u128");
  return value;
}

function u32(value: number): bigint {
  if (!Number.isInteger(value) || value < 0 || value > U32_MAX) throw new Error("bad index");
  return BigInt(value);
}

const span = (items: bigint[]) => [BigInt(items.length), ...items];

export function serializeAction(action: ClientAction): bigint[] {
  const tag = BigInt(VARIANTS.indexOf(action.kind));
  switch (action.kind) {
    case "SetViewingKey":
      return [tag, action.random];
    case "OpenChannel":
      return [tag, action.recipient, u32(action.index), action.random, action.salt];
    case "OpenSubchannel":
      return [
        tag,
        action.recipient,
        action.recipientPublicKey,
        action.channelKey,
        u32(action.index),
        action.token,
        action.salt,
      ];
    case "CreateEncNote":
      return [
        tag,
        action.recipient,
        action.recipientPublicKey,
        action.token,
        u128(action.amount),
        u32(action.index),
        u128(action.salt),
      ];
    case "CreateOpenNote":
      return [
        tag,
        action.recipient,
        action.recipientPublicKey,
        action.token,
        u32(action.index),
        action.random,
      ];
    case "Deposit":
      return [tag, action.token, u128(action.amount)];
    case "UseNote":
      return [tag, action.channelKey, action.token, u32(action.index)];
    case "Withdraw":
      return [tag, action.to, action.token, u128(action.amount), action.random];
    case "InvokeExternal":
      return [tag, action.contract, ...span(action.calldata)];
    case "ComputeAndInvoke":
      return [tag, action.contract, ...span(action.computeData), ...span(action.invokeData)];
  }
}

/** `Span<ClientAction>`: the part of the pool call the signers approve. */
export const serializeActions = (actions: ClientAction[]) => [
  BigInt(actions.length),
  ...actions.flatMap(serializeAction),
];

/** What the leader and the guardian sign for these actions. */
export const hashActions = (actions: ClientAction[]) => actionsHash(serializeActions(actions));

/**
 * Calldata of the pool's `compile_actions(user_addr, user_private_key, actions)`. It holds the
 * vault's pool key, so it is built in the browser of whoever submits and never sent here.
 */
export const poolCalldata = (vault: bigint, poolKey: bigint, actions: ClientAction[]) => [
  vault,
  poolKey,
  ...serializeActions(actions),
];

// ---- Shadow-account trades ----

export interface Call {
  to: bigint;
  selector: bigint;
  calldata: bigint[];
}

export type CollectPolicy = { kind: "All" } | { kind: "Diff" } | { kind: "Exact"; amount: bigint };

export interface OpenNote {
  noteId: bigint;
  token: bigint;
  collect: CollectPolicy;
}

const u256 = (v: bigint) => [v & U128_MAX, v >> 128n];
export const selector = (name: string) => BigInt(hash.getSelectorFromName(name));

/** `(Array<Call>, Span<OpenNote>)`: the anonymizer's invoke data for a trade. */
export function invokeData(calls: Call[], notes: OpenNote[]): bigint[] {
  const out: bigint[] = [BigInt(calls.length)];
  for (const c of calls) out.push(c.to, c.selector, ...span(c.calldata));
  out.push(BigInt(notes.length));
  for (const n of notes) {
    out.push(n.noteId, n.token);
    if (n.collect.kind === "All") out.push(0n);
    else if (n.collect.kind === "Diff") out.push(1n);
    else out.push(2n, u128(n.collect.amount));
  }
  return out;
}

/**
 * The calls a shadow account makes for one trade: open the trade guard, run the router calls,
 * close the guard. The vault refuses any trade not shaped like this.
 */
export function guardedCalls(
  guard: bigint,
  tokenIn: bigint,
  tokenOut: bigint,
  minOut: bigint,
  route: Call[],
): Call[] {
  return [
    { to: guard, selector: selector("begin"), calldata: [tokenIn, tokenOut] },
    ...route,
    { to: guard, selector: selector("end"), calldata: u256(minOut) },
  ];
}

/** Approve plus swap on the Sepolia test router (`MockDex`), the route the tests use. */
export function testRouterRoute(
  router: bigint,
  tokenIn: bigint,
  tokenOut: bigint,
  amountIn: bigint,
  minOut: bigint,
): Call[] {
  return [
    { to: tokenIn, selector: selector("approve"), calldata: [router, ...u256(amountIn)] },
    {
      to: router,
      selector: selector("swap"),
      calldata: [tokenIn, tokenOut, ...u256(amountIn), ...u256(minOut)],
    },
  ];
}

export interface TradeActionsInput {
  vault: bigint;
  vaultPublicKey: bigint;
  anonymizer: bigint;
  dapp: bigint;
  /** First unused shadow nonce, from the anonymizer's `get_shadow_accounts`. */
  nonce: bigint;
  /** The fresh shadow account's address for that nonce. */
  shadow: bigint;
  /** The note the trade spends. */
  note: { channelKey: bigint; token: bigint; index: number; amount: bigint };
  amountIn: bigint;
  tokenOut: bigint;
  /** Id and index of the open note the bought token is collected into. */
  outNoteId: bigint;
  outIndex: number;
  /** Index for the change note, if the trade spends less than the whole note. */
  changeIndex: number;
  changeSalt: bigint;
  calls: Call[];
  random: bigint;
}

/** One trade, in the order the vault's tests use. */
export function tradeActions(t: TradeActionsInput): ClientAction[] {
  if (t.amountIn <= 0n || t.amountIn > t.note.amount) throw new Error("bad trade amount");
  const actions: ClientAction[] = [
    { kind: "UseNote", channelKey: t.note.channelKey, token: t.note.token, index: t.note.index },
    {
      kind: "CreateOpenNote",
      recipient: t.vault,
      recipientPublicKey: t.vaultPublicKey,
      token: t.tokenOut,
      index: t.outIndex,
      random: t.random,
    },
    { kind: "Withdraw", to: t.shadow, token: t.note.token, amount: t.amountIn, random: t.random },
    {
      kind: "ComputeAndInvoke",
      contract: t.anonymizer,
      computeData: [t.dapp, t.nonce],
      invokeData: invokeData(t.calls, [
        { noteId: t.outNoteId, token: t.tokenOut, collect: { kind: "All" } },
      ]),
    },
  ];
  if (t.note.amount > t.amountIn) {
    actions.push({
      kind: "CreateEncNote",
      recipient: t.vault,
      recipientPublicKey: t.vaultPublicKey,
      token: t.note.token,
      amount: t.note.amount - t.amountIn,
      index: t.changeIndex,
      salt: t.changeSalt,
    });
  }
  return actions;
}
