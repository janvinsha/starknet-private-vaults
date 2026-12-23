// Veilfund on Sepolia, v7. See README.md in this folder. Bundle with build.sh before sending.
//
//   node deploy.mjs <account>          deploy the v7 contracts next to the v6 ones
//   node deploy.mjs <account> prices   refresh the test prices (they expire after 48 hours)
//   node deploy.mjs <account> demo     run the whole demo flow against the hosted guardian
//   node deploy.mjs <account> autonav  let the hosted guardian keep your vault's NAV fresh
//
// v7 adds two factories that name the guardian for every vault: one on Starknet's real STRK20
// pool, and one on a test pool (DEMO) where trades and NAVs run end to end today. The test pool
// skips the pool's own proof and is labelled as a stand-in everywhere.
import { Account, CallData, ec, hash, num, RpcProvider } from "starknet";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { guardedCalls, hashActions, serializeActions, testRouterRoute, tradeActions } from "../../server/src/actions.ts";
import { approvalHash } from "../../server/src/approval.ts";
import { channelKey, derivePublicKey, noteId, nullifierKeyHash, poseidon, shortStringFelt } from "../../server/src/nav.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const RPC = process.env.RPC_URL || "https://starknet-sepolia.drpc.org";
const KEYSTORE = process.env.KEYSTORE || join(homedir(), ".starkli-wallets", "keystore.json");
const V6_DIR = process.env.V6_DIR || join(HERE, "..", "vault-deploy-v6");
const STATE = join(HERE, "progress.json");
const UDC = "0x02ceed65a4bd731034c01113685c831b01c15d7d432f71afb1cf1634b53a2125";
const SEPOLIA = 0x534e5f5345504f4c4941n;
const CHAIN = "SN_SEPOLIA";
const VOYAGER = "https://sepolia.voyager.online";
// Starknet's own STRK20 pool and shadow-account anonymizer on Sepolia, and Sepolia's STRK token.
const POOL = "0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91";
const ANONYMIZER = "0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147";
const STRK_FEE_TOKEN = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const NAMES = [
  "MockPrivacyPool",
  "MockShadowAccount",
  "MockShadowAnonymizer",
  "DemoNavVerifier",
  "NavReporter",
  "PrivateVault",
  "VaultFactory",
];
const U = 10n ** 6n;
const STRK = 10n ** 18n;
const PRICES = { usdc: 100000000n, weth: 300000000000n, strk: 50000000n };
const PAIRS = { usdc: "USDC/USD", weth: "ETH/USD", strk: "STRK/USD" };
const ORACLE = { max_staleness: 2 * 86400, min_sources: 3, sources: 5 };
const DAPP = shortStringFelt("VEILFUND");
const FULFILLED = 2n;
const DEMO = {
  name: "Veilfund demo: test pool",
  symbol: "vfTEST",
  fees: { entry_fee_bps: 50, exit_fee_bps: 50, management_fee_bps: 200 },
  guards: {
    max_nav_age: 86400,
    // Two minutes between NAVs, so the demo's second NAV comes quickly.
    min_epoch_interval: 120,
    loss_stop_bps: 2000,
    min_leader_stake_bps: 100,
    payout_tolerance_bps: 50,
    vault_deposit_cap: 0,
    depositor_cap: 0,
    escape_delay: 3 * 86400,
    escape_unshield_window: 2 * 86400,
    max_trade_bps: 2500,
    max_slippage_bps: 100,
  },
  stake: 100n * U,
  deposit: 1000n * U,
  trade: 100n * U,
  unshield: 300n * U,
};

const hex = (x) => num.toHex(x);
const str = (s) => BigInt("0x" + Buffer.from(s, "latin1").toString("hex"));
const pos = (...xs) => BigInt(hash.computePoseidonHashOnElements(xs.map((x) => BigInt(x))));
const u256 = (x) => [BigInt(x) & ((1n << 128n) - 1n), BigInt(x) >> 128n];
const fromU256 = (r, i = 0) => BigInt(r[i]) + (BigInt(r[i + 1]) << 128n);
const call = (to, ep, data) => ({ contractAddress: hex(to), entrypoint: ep, calldata: data.map((d) => hex(d)) });
const newKey = () => BigInt("0x" + Buffer.from(ec.starkCurve.utils.randomPrivateKey()).toString("hex"));
/** Note salts are u128 in the pool. */
const newSalt = () => BigInt("0x" + randomBytes(15).toString("hex"));
const fmt = (v, decimals) => (Number(v) / 10 ** decimals).toLocaleString("en-US", { maximumFractionDigits: 4 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {});
const save = (s) => writeFileSync(STATE, JSON.stringify(s, null, 2), { mode: 0o600 });

async function ask(prompt, hidden) {
  process.stdout.write(prompt);
  const { stdin } = process;
  if (hidden && stdin.isTTY) stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  let out = "";
  return new Promise((res) => {
    const on = (ch) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") {
          stdin.removeListener("data", on);
          if (hidden && stdin.isTTY) stdin.setRawMode(false);
          stdin.pause();
          process.stdout.write("\n");
          return res(out);
        }
        if (c === "\x03") process.exit(1);
        if (c === "\x7F") out = out.slice(0, -1);
        else out += c;
      }
    };
    stdin.on("data", on);
  });
}

function decryptKeystore(file, password) {
  const ks = JSON.parse(readFileSync(file, "utf8"));
  const c = ks.crypto || ks.Crypto;
  if (c.kdf !== "scrypt") throw new Error("Unexpected keystore format: " + c.kdf);
  const p = c.kdfparams;
  const dk = scryptSync(Buffer.from(password, "utf8"), Buffer.from(p.salt, "hex"), p.dklen, { N: p.n, r: p.r, p: p.p, maxmem: 512 * 1024 * 1024 });
  const ct = Buffer.from(c.ciphertext, "hex");
  const mac = Buffer.from(keccak_256(Buffer.concat([dk.subarray(16, 32), ct]))).toString("hex");
  if (mac !== c.mac.toLowerCase()) throw new Error("Wrong password for the starkli keystore.");
  const d = createDecipheriv("aes-128-ctr", dk.subarray(0, 16), Buffer.from(c.cipherparams.iv, "hex"));
  return "0x" + Buffer.concat([d.update(ct), d.final()]).toString("hex");
}

function loadClasses() {
  const C = {};
  for (const n of NAMES) {
    const j = JSON.parse(readFileSync(join(HERE, "classes", `${n}.json`), "utf8"));
    C[n] = { ...j, abi: JSON.parse(j.contract_class.abi) };
    C[n].sierra = { ...j.contract_class, abi: C[n].abi };
    if (BigInt(hash.computeContractClassHash(C[n].sierra)) !== BigInt(j.class_hash)) throw new Error(`${n}: class hash check failed`);
  }
  return C;
}

/** What v6 left: the test tokens, prices, DEX, trade guard, guardian account and its key. */
function loadV6() {
  const file = join(V6_DIR, "progress.json");
  if (!existsSync(file))
    throw new Error(`Can't find the v6 deploy at ${file}. Put this folder next to vault-deploy-v6, or run with V6_DIR=<path to vault-deploy-v6>.`);
  const v6 = JSON.parse(readFileSync(file, "utf8"));
  const a = v6.addresses || {};
  for (const k of ["usdc", "weth", "strk", "pragma", "dex", "tradeGuard", "guardian"])
    if (!a[k]) throw new Error(`The v6 progress.json has no ${k} address; the v6 deploy did not finish.`);
  if (!v6.guardianKey || !v6.accountClass) throw new Error("The v6 progress.json has no guardian key or account class.");
  return v6;
}

const priceCalls = (a, now) =>
  ["usdc", "weth", "strk"].map((t) => call(a.pragma, "set_response", [str(PAIRS[t]), PRICES[t], 8, now, ORACLE.sources, 1]));

/** Every v7 contract in one multicall, at addresses fixed by your account and the salt. */
function plan(me, C, s, v6, now) {
  const a = { ...pick(v6.addresses, ["usdc", "weth", "strk", "pragma", "dex", "tradeGuard", "guardian"]), pool: POOL, anonymizer: ANONYMIZER };
  const calls = [];
  const add = (key, classHash, i, ctor) => {
    const salt = hex(pos(BigInt(s.salt), i));
    const data = ctor.map((x) => BigInt(x));
    const uniqueSalt = ec.starkCurve.pedersen(BigInt(me), BigInt(salt));
    a[key] = hex(hash.calculateContractAddressFromHash(uniqueSalt, classHash, data, UDC));
    calls.push(call(UDC, "deploy_contract", [classHash, salt, 1, data.length, ...data]));
  };
  const compile = (name, args) => new CallData(C[name].abi).compile("constructor", args);
  const oracle = { pragma: a.pragma, max_staleness: ORACLE.max_staleness, min_sources: ORACLE.min_sources };
  const feeds = ["usdc", "weth", "strk"].map((t) => ({ token: a[t], pair_id: str(PAIRS[t]) }));
  const factory = (pool, anonymizer, reporter, verifier) => ({
    config: {
      vault_class_hash: C.PrivateVault.class_hash,
      pool,
      anonymizer,
      trade_guard: a.tradeGuard,
      nav_reporter: reporter,
      oracle,
      routers: [a.dex],
      tokens: feeds,
      owner: me,
      guardian: a.guardian,
      nav_verifier: verifier,
    },
  });

  // DEMO stand-ins: a pool that applies actions without the pool's own proof, an anonymizer and
  // shadow accounts that behave like StarkWare's, and a verifier that takes the guardian's NAV.
  add("testPool", C.MockPrivacyPool.class_hash, 1, compile("MockPrivacyPool", { test_setters: false }));
  add("testAnonymizer", C.MockShadowAnonymizer.class_hash, 2, compile("MockShadowAnonymizer", { pool: a.testPool, shadow_class_hash: C.MockShadowAccount.class_hash }));
  add("testNavReporter", C.NavReporter.class_hash, 3, compile("NavReporter", { pool: a.testPool }));
  add("demoNavVerifier", C.DemoNavVerifier.class_hash, 4, []);
  add("navReporter", C.NavReporter.class_hash, 5, compile("NavReporter", { pool: POOL }));
  // The real-pool factory needs a STARK proof for every NAV (no verifier).
  add("factory", C.VaultFactory.class_hash, 6, compile("VaultFactory", factory(POOL, ANONYMIZER, a.navReporter, 0)));
  add("demoFactory", C.VaultFactory.class_hash, 7, compile("VaultFactory", factory(a.testPool, a.testAnonymizer, a.testNavReporter, a.demoNavVerifier)));
  // A second wallet for the demo's depositor, of the same kind as yours, with a key kept here.
  add("depositor", v6.accountClass, 8, [ec.starkCurve.getStarkKey(hex(s.depositorKey))]);
  calls.push(...priceCalls(a, now));
  // Gas for the guardian, which posts the demo NAVs, and for the depositor.
  calls.push(call(STRK_FEE_TOKEN, "transfer", [a.guardian, ...u256(10n * STRK)]));
  calls.push(call(STRK_FEE_TOKEN, "transfer", [a.depositor, ...u256(5n * STRK)]));
  return { a, calls };
}

const createCalldata = (C, a, poolKey, salt) =>
  new CallData(C.VaultFactory.abi).compile("create_vault", {
    params: { name: DEMO.name, symbol: DEMO.symbol, asset: a.usdc, tokens: [a.weth, a.strk], nullifier_key_hash: nullifierKeyHash(BigInt(poolKey)), fee_config: DEMO.fees, guards: DEMO.guards, salt },
  });

/** The trade the demo makes: 100 tUSDC for tWETH through a fresh shadow account. */
function demoTrade(a, vault, pub, ck, shielded, nonce, shadow, perWeth) {
  const usdc = BigInt(a.usdc), weth = BigInt(a.weth);
  const minOut = (((DEMO.trade * 10n ** 18n) / perWeth) * 9950n) / 10000n;
  const route = testRouterRoute(BigInt(a.dex), usdc, weth, DEMO.trade, minOut);
  const proposal = {
    kind: "trade", dapp: DAPP, nonce, shadow,
    note: { token: usdc, index: 0, amount: shielded },
    amountIn: DEMO.trade, tokenOut: weth, outNoteId: noteId(ck, weth, 0), outIndex: 0,
    changeIndex: 1, changeSalt: newSalt(), random: newKey(), minOut, route,
  };
  const { kind: _k, ...t } = proposal;
  const actions = tradeActions({ ...t, vault, vaultPublicKey: pub, anonymizer: BigInt(a.testAnonymizer), note: { ...t.note, channelKey: ck }, calls: guardedCalls(BigInt(a.tradeGuard), usdc, weth, minOut, route) });
  return { proposal, actions };
}

async function read(provider, to, ep, data = []) {
  return provider.callContract({ contractAddress: hex(to), entrypoint: ep, calldata: data.map((d) => hex(d)) });
}

async function send(provider, label, run) {
  process.stdout.write(`${label}... `);
  const { transaction_hash } = await run();
  process.stdout.write(`sent ${VOYAGER}/tx/${transaction_hash}\n  waiting to be accepted... `);
  const r = await provider.waitForTransaction(transaction_hash, { retryInterval: 4e3 });
  if (r.execution_status && r.execution_status !== "SUCCEEDED") throw new Error(`${label} reverted: ${r.revert_reason || "no reason given"}`);
  console.log("accepted");
  return transaction_hash;
}

async function createdVault(provider, factory, txHash) {
  const r = await provider.getTransactionReceipt(txHash);
  const sel = BigInt(hash.getSelectorFromName("VaultCreated"));
  const ev = (r.events || r.value?.events || []).find((e) => BigInt(e.from_address) === BigInt(factory) && BigInt(e.keys[0]) === sel);
  if (!ev) throw new Error("The create transaction has no VaultCreated event.");
  return hex(ev.keys[1]);
}

const chainNow = async (provider) => Number((await provider.getBlockWithTxHashes("latest")).timestamp);

function writeGuardianEnv(s, v6) {
  writeFileSync(
    join(HERE, "guardian.env"),
    [
      "# Railway variables for the hosted guardian (server/). Keep this file private.",
      "# Railway > your service > Variables > Raw Editor: paste every line below.",
      `STARKNET_RPC_URL=${RPC}`,
      "CHAIN_ID=SN_SEPOLIA",
      `FACTORY_ADDRESS=${s.addresses.demoFactory}`,
      `GUARDIAN_ADDRESS=${v6.addresses.guardian}`,
      `GUARDIAN_PRIVATE_KEY=${hex(v6.guardianKey)}`,
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
}

function writeDeployments(s, me) {
  const a = s.addresses;
  const out = {
    network: "sepolia",
    version: 7,
    owner: me,
    guardian: a.guardian,
    realPool: { pool: POOL, anonymizer: ANONYMIZER, factory: a.factory, navReporter: a.navReporter, nav: "STARK proof required" },
    demo: {
      label: "DEMO: test pool and demo NAV verifier, not StarkWare's pool or prover",
      factory: a.demoFactory,
      pool: a.testPool,
      anonymizer: a.testAnonymizer,
      navReporter: a.testNavReporter,
      navVerifier: a.demoNavVerifier,
      vault: s.demo?.vault,
    },
    shared: pick(a, ["usdc", "weth", "strk", "pragma", "dex", "tradeGuard"]),
  };
  writeFileSync(join(HERE, "deployments-v7.json"), JSON.stringify(out, null, 2));
}

async function deploy(provider, acct, me, s, C, v6) {
  console.log(`\n1. Publishing ${NAMES.length} contracts (ones already on Sepolia are skipped)`);
  for (const n of NAMES) {
    if (s.declared[n]) { console.log(`${n}: done`); continue; }
    let known = false;
    try { await provider.getClassByHash(C[n].class_hash); known = true; } catch {}
    if (known) { s.declared[n] = "already published"; save(s); console.log(`${n}: already on Sepolia`); continue; }
    const dec = (cch) => send(provider, `Publishing ${n}`, () => acct.declare({ contract: C[n].sierra, classHash: C[n].class_hash, compiledClassHash: cch }));
    try {
      s.declared[n] = await dec(C[n].cch_blake);
    } catch (e) {
      if (!/compiled class hash|mismatch/i.test(String(e?.message || e))) throw e;
      console.log("\n  retrying with the older code hash");
      s.declared[n] = await dec(C[n].cch_poseidon);
    }
    save(s);
  }

  console.log("\n2. Deploying both factories, the demo stand-ins and a depositor wallet, in one transaction");
  const now = await chainNow(provider);
  const { a, calls } = plan(me, C, s, v6, now);
  s.addresses = a;
  save(s);
  if (!s.steps.deploy) {
    s.steps.deploy = await send(provider, "Deploy v7", () => acct.execute(calls));
    save(s);
  }
  writeGuardianEnv(s, v6);
  writeDeployments(s, me);

  console.log("\n3. Checking");
  const yes = (b) => (b ? "yes" : "NO");
  for (const [label, f] of [["Real-pool", a.factory], ["Demo", a.demoFactory]]) {
    const g = BigInt((await read(provider, f, "guardian"))[0]);
    const o = BigInt((await read(provider, f, "owner"))[0]);
    const v = BigInt((await read(provider, f, "nav_verifier"))[0]);
    console.log(`  ${label} factory: guardian set ${yes(g === BigInt(a.guardian))}, owner is you ${yes(o === BigInt(me))}, NAV ${v === 0n ? "needs a STARK proof" : "uses the demo verifier"}`);
  }
  console.log(`  Guardian STRK for gas: ${fmt(fromU256(await read(provider, STRK_FEE_TOKEN, "balance_of", [a.guardian])), 18)}`);

  console.log("\nDeployed. Next:");
  console.log("  1. Put the guardian on Railway with the lines in guardian.env (README.txt, part 2).");
  console.log(`  2. Run the demo: GUARDIAN_URL=https://<your-railway-domain> node deploy.mjs ${process.argv[2]} demo`);
  console.log("\nFor the web app (Vercel > Settings > Environment Variables):");
  console.log(`  NEXT_PUBLIC_STARKNET_RPC_URL=${RPC}`);
  console.log("  NEXT_PUBLIC_STARKNET_NETWORK=sepolia");
  console.log(`  NEXT_PUBLIC_VAULT_FACTORY_ADDRESS=${a.demoFactory}`);
  console.log("  NEXT_PUBLIC_TEST_FAUCET=true");
  console.log("\nAll addresses are in deployments-v7.json. progress.json and guardian.env hold private keys: keep them on this Mac.");
  console.log("\nPaste this output back in the chat.");
}

// ---- Automatic NAVs: the leader's one-time consent ----

/**
 * DEMO: signs, as the vault's leader, a 30-day consent for the hosted guardian to post this
 * vault's NAVs, and sends it the vault's pool key (public on the test pool anyway). The guardian
 * then posts a fresh NAV before the last one gets too old, and keeps the test prices fresh.
 * VAULT and POOL_KEY pick another vault you lead; the default is the demo vault.
 */
async function autonav(provider, me, pk, s) {
  const url = (process.env.GUARDIAN_URL || "https://starknet-private-vaults-production.up.railway.app").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(url)) throw new Error("Set GUARDIAN_URL to the guardian's Railway address");
  const vault = BigInt(process.env.VAULT || s.demo?.vault || 0);
  const poolKey = BigInt(process.env.POOL_KEY || s.demo?.poolKey || 0);
  if (vault === 0n || poolKey === 0n) throw new Error("No demo vault in progress.json; set VAULT and POOL_KEY");
  const leader = BigInt((await read(provider, vault, "leader"))[0]);
  if (leader !== BigInt(me)) throw new Error(`You don't lead ${hex(vault)}; its leader is ${hex(leader)}`);
  const expires = BigInt((await chainNow(provider)) + 30 * 86400);
  const message = poseidon([shortStringFelt("VF_AUTO_NAV"), vault]);
  const sig = ec.starkCurve.sign(hex(approvalHash(CHAIN, BigInt(me), vault, message, expires)), pk);
  const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? hex(x) : x));
  process.stdout.write(`Turning on automatic NAVs for ${hex(vault)}... `);
  const res = await fetch(url + "/v1/auto-nav", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: json({ vault, expires, leaderSignature: [sig.r, sig.s], poolKey }),
  });
  const out = await res.json().catch(() => ({ error: `${res.status} ${res.statusText}` }));
  if (!res.ok) throw new Error(`the guardian refused: ${out.error || res.status}`);
  console.log("on until " + new Date(Number(BigInt(out.until)) * 1000).toISOString().slice(0, 10));
  if (out.fresh?.error) throw new Error(`consent saved, but the first NAV failed: ${out.fresh.error}`);
  console.log(out.fresh?.posted?.length ? `Fresh NAV posted for epoch ${out.fresh.posted.map((e) => BigInt(e)).join(", ")}.` : `NAV: ${out.fresh?.reason}.`);
  const cp = await read(provider, vault, "latest_checkpoint");
  const age = (await chainNow(provider)) - Number(BigInt(cp[1]));
  console.log(`Latest NAV is ${Math.round(age / 60)} minutes old. Deposits are open while it's fresh.`);
  console.log("Paste this output back in the chat.");
}

// ---- The demo flow, run against the hosted guardian ----

async function demo(provider, acct, me, pk, s) {
  const url = (process.env.GUARDIAN_URL || "").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(url)) throw new Error("Set GUARDIAN_URL to the guardian's Railway address, e.g. GUARDIAN_URL=https://veilfund-guardian.up.railway.app");
  if (!s.steps?.deploy) throw new Error("Run the deploy first: node deploy.mjs <account>");
  const C = loadClasses();
  const a = s.addresses;
  const d = (s.demo ||= {});
  const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? hex(x) : x));
  const guardian = async (path, body) => {
    const res = await fetch(url + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: json(body) } : {});
    const out = await res.json().catch(() => ({ error: `${res.status} ${res.statusText}` }));
    if (!res.ok) throw new Error(`the guardian refused ${path}: ${out.error || res.status}`);
    return out;
  };
  const sign = (h) => {
    const sig = ec.starkCurve.sign(hex(h), pk);
    return [sig.r, sig.s];
  };
  const depositor = new Account({ provider, address: a.depositor, signer: hex(s.depositorKey) });

  console.log("\n0. Checking the hosted guardian");
  const info = await guardian("/info");
  if (BigInt(info.guardian?.address ?? 0) !== BigInt(a.guardian)) throw new Error("The guardian at GUARDIAN_URL is not the factory's guardian. Check GUARDIAN_ADDRESS on Railway.");
  if (BigInt(info.factory) !== BigInt(a.demoFactory)) throw new Error("The guardian at GUARDIAN_URL serves another factory. Check FACTORY_ADDRESS on Railway.");
  console.log(`  ${url} is the demo factory's guardian`);

  console.log("\n1. Creating a vault on the demo factory, led by you");
  d.poolKey ||= hex(newKey());
  d.vaultSalt ||= "0x" + randomBytes(30).toString("hex");
  save(s);
  if (!d.create) {
    const params = createCalldata(C, a, d.poolKey, d.vaultSalt);
    d.create = await send(provider, `Create "${DEMO.name}"`, () => acct.execute([{ contractAddress: a.demoFactory, entrypoint: "create_vault", calldata: params }]));
    save(s);
  }
  d.vault ||= await createdVault(provider, a.demoFactory, d.create);
  save(s);
  writeDeployments(s, me);
  const vault = BigInt(d.vault);
  const poolKey = BigInt(d.poolKey);
  const pub = derivePublicKey(poolKey);
  const ck = channelKey(vault, poolKey, vault, pub);
  const usdc = BigInt(a.usdc);
  const weth = BigInt(a.weth);
  writeFileSync(join(HERE, "pool-key.json"), JSON.stringify({ warning: "Opens every note of the demo vault in the test pool. The test pool takes this key in its calls, so treat it as public.", vault: d.vault, pool_key: d.poolKey }, null, 2), { mode: 0o600 });
  console.log(`  Vault ${VOYAGER}/contract/${d.vault}`);

  console.log("\n2. Your 100 tUSDC leader stake and the depositor's 1,000 tUSDC");
  if (!d.stake) {
    const shares = fromU256(await read(provider, vault, "preview_deposit", u256(DEMO.stake)));
    d.stake = await send(provider, "Lock 100 tUSDC as leader stake", () => acct.execute([
      call(usdc, "mint", [me, ...u256(DEMO.stake)]),
      call(usdc, "approve", [vault, ...u256(DEMO.stake)]),
      call(vault, "deposit_leader_stake", [...u256(DEMO.stake), ...u256((shares * 99n) / 100n)]),
    ]));
    save(s);
  }
  if (!d.deposit) {
    const shares = fromU256(await read(provider, vault, "preview_deposit", u256(DEMO.deposit)));
    d.deposit = await send(provider, "Depositor deposits 1,000 tUSDC", () => depositor.execute([
      call(usdc, "mint", [a.depositor, ...u256(DEMO.deposit)]),
      call(usdc, "approve", [vault, ...u256(DEMO.deposit)]),
      call(vault, "deposit", [...u256(DEMO.deposit), a.depositor, ...u256((shares * 99n) / 100n)]),
    ]));
    save(s);
  }

  // One pool transaction: you sign, the hosted guardian checks and co-signs, you send it.
  const pooled = async (label, proposal, actions, extra = {}) => {
    const expires = BigInt((await chainNow(provider)) + 300);
    const h = hashActions(actions);
    const res = await guardian("/v1/approve", { vault, expires, leaderSignature: sign(approvalHash(CHAIN, BigInt(me), vault, h, expires)), proposal, ...extra });
    if (BigInt(res.actionsHash) !== h) throw new Error(`${label}: the guardian signed different actions`);
    const sig = res.signature.map((x) => BigInt(x));
    console.log(`  the guardian co-signed: ${label.toLowerCase()}`);
    return send(provider, label, () => acct.execute([call(a.testPool, "execute_client", [vault, poolKey, ...serializeActions(actions), sig.length, ...sig])]));
  };
  const navPost = async (label, notes) => {
    const target = await guardian(`/v1/nav-target/${hex(vault)}`);
    const epoch = BigInt(target.epoch);
    const expires = BigInt((await chainNow(provider)) + 300);
    const message = poseidon([shortStringFelt("VF_NAV"), vault, epoch]);
    process.stdout.write(`${label}: the guardian snapshots, computes and posts it... `);
    const res = await guardian("/v1/nav", { vault, epoch, expires, leaderSignature: sign(approvalHash(CHAIN, BigInt(me), vault, message, expires)), poolKey, notes, holdingsSalt: newKey() });
    console.log(`posted, NAV ${fmt(BigInt(res.nav), 6)} tUSDC for epoch ${BigInt(res.epoch)}`);
    for (const t of Object.values(res.transactions)) console.log(`  ${VOYAGER}/tx/${t}`);
    return hex(res.epoch);
  };

  console.log("\n3. Moving the vault's tUSDC into the test pool");
  if (!d.register) {
    const random = newKey(), salt = newKey();
    d.register = await pooled("Register the vault with the pool", { kind: "register", random, salt }, [
      { kind: "SetViewingKey", random },
      { kind: "OpenChannel", recipient: vault, index: 0, random, salt },
    ]);
    save(s);
  }
  if (!d.shield) {
    const amount = fromU256(await read(provider, usdc, "balance_of", [vault]));
    const salt = newSalt();
    d.shield = await pooled(`Shield ${fmt(amount, 6)} tUSDC into a private note`, { kind: "shield", token: usdc, amount, index: 0, salt }, [
      { kind: "Deposit", token: usdc, amount },
      { kind: "CreateEncNote", recipient: vault, recipientPublicKey: pub, token: usdc, amount, index: 0, salt },
    ]);
    d.shielded = hex(amount);
    save(s);
  }
  const shielded = BigInt(d.shielded);

  console.log("\n4. First NAV (DEMO: posted by the guardian through the demo verifier, no STARK proof yet)");
  if (!d.nav1) {
    d.nav1 = await navPost("NAV 1", [{ token: usdc, index: 0 }]);
    save(s);
  }

  console.log("\n5. A private trade: 100 tUSDC for tWETH through a fresh shadow account");
  if (!d.trade) {
    const identity = poseidon([shortStringFelt("IDENTITY_KEY_TAG:V1"), vault, poolKey, BigInt(a.testAnonymizer)]);
    const partial = poseidon([identity, DAPP]);
    const used = await read(provider, a.testAnonymizer, "get_shadow_accounts", [partial, 0, 50, 1]);
    const nonce = BigInt(used[0]);
    const fresh = await read(provider, a.testAnonymizer, "get_shadow_accounts", [partial, nonce, nonce + 1n, 0]);
    const shadow = BigInt(fresh[2]);
    const perWeth = fromU256(await read(provider, vault, "quote", [weth, ...u256(10n ** 18n)]));
    const { proposal, actions } = demoTrade(a, vault, pub, ck, shielded, nonce, shadow, perWeth);
    d.trade = await pooled("Trade 100 tUSDC for tWETH", proposal, actions, { poolKey, notes: [{ token: usdc, index: 0 }] });
    console.log(`  shadow account ${VOYAGER}/contract/${hex(shadow)} (fresh, not linked to the vault on chain)`);
    save(s);
  }
  const change = shielded - DEMO.trade;

  console.log("\n6. Unshielding 300 tUSDC so withdrawals can be paid");
  if (!d.unshield) {
    const random = newKey(), changeSalt = newSalt();
    d.unshield = await pooled("Unshield 300 tUSDC", { kind: "unshield", note: { token: usdc, index: 1, amount: change }, amount: DEMO.unshield, changeIndex: 2, changeSalt, random }, [
      { kind: "UseNote", channelKey: ck, token: usdc, index: 1 },
      { kind: "Withdraw", to: vault, token: usdc, amount: DEMO.unshield, random },
      { kind: "CreateEncNote", recipient: vault, recipientPublicKey: pub, token: usdc, amount: change - DEMO.unshield, index: 2, salt: changeSalt },
    ], { poolKey });
    save(s);
  }

  console.log("\n7. The depositor asks to withdraw a fifth of their shares");
  if (!d.request) {
    const shares = fromU256(await read(provider, vault, "balance_of", [a.depositor])) / 5n;
    const id = BigInt((await read(provider, vault, "withdrawal_count"))[0]);
    d.request = await send(provider, "Request withdrawal", () => depositor.execute([call(vault, "request_withdrawal", [...u256(shares), a.depositor])]));
    d.requestId = hex(id);
    d.requestShares = hex(shares);
    save(s);
  }

  console.log("\n8. Second NAV, after the request, so the payout uses a price from after it");
  if (!d.nav2) {
    const snap = await read(provider, vault, "latest_snapshot");
    const ready = Number(snap[1]) + DEMO.guards.min_epoch_interval + 5;
    for (let now = await chainNow(provider); now < ready; now = await chainNow(provider)) {
      process.stdout.write(`  waiting about ${ready - now}s for the next NAV epoch   \r`);
      await sleep(10_000);
    }
    d.nav2 = await navPost("NAV 2", [{ token: usdc, index: 2 }, { token: weth, index: 0 }]);
    save(s);
  }

  console.log("\n9. The depositor pays out their own withdrawal");
  if (!d.fulfill) {
    const cp = await read(provider, vault, "latest_checkpoint");
    const nav = fromU256(cp, 2), supply = fromU256(cp, 4);
    const shares = BigInt(d.requestShares);
    const fee = (shares * BigInt(DEMO.fees.exit_fee_bps) + 9999n) / 10000n;
    const owed = ((shares - fee) * (nav + 1n)) / (supply + 1000n);
    const pay = owed + owed / 1000n + 1n;
    const before = fromU256(await read(provider, usdc, "balance_of", [a.depositor]));
    d.fulfill = await send(provider, `Depositor pays themselves ${fmt(pay, 6)} tUSDC`, () => depositor.execute([call(vault, "fulfill_withdrawal", [BigInt(d.requestId), 1, usdc, ...u256(pay)])]));
    const after = fromU256(await read(provider, usdc, "balance_of", [a.depositor]));
    d.paid = hex(after - before);
    save(s);
  }

  console.log("\n10. Checking");
  const cp = await read(provider, vault, "latest_checkpoint");
  const w = await read(provider, vault, "withdrawal", [BigInt(d.requestId)]);
  console.log(`  NAVs posted: ${BigInt((await read(provider, vault, "checkpoint_count"))[0])}, latest ${fmt(fromU256(cp, 2), 6)} tUSDC`);
  console.log(`  Vault's public tUSDC (the rest is in private notes): ${fmt(fromU256(await read(provider, usdc, "balance_of", [vault])), 6)}`);
  console.log(`  Vault's public tWETH (its tWETH sits in a private note): ${fmt(fromU256(await read(provider, weth, "balance_of", [vault])), 18)}`);
  console.log(`  Withdrawal paid: ${BigInt(w[w.length - 1]) === FULFILLED ? "yes" : "NO"}, the depositor received ${fmt(BigInt(d.paid), 6)} tUSDC`);
  console.log(`\nThe demo ran end to end on vault ${d.vault}.`);
  console.log("Paste this output back in the chat.");
}

/** Offline check of everything the script builds, with no network and no keys. */
function dryRun(me, s, v6) {
  const C = loadClasses();
  const p = plan(me, C, s, v6, 1700000000);
  const a = p.a;
  const poolKey = newKey(), vault = 0x1234n, pub = derivePublicKey(poolKey);
  const ck = channelKey(vault, poolKey, vault, pub);
  const t = demoTrade(a, vault, pub, ck, 1100n * U, 0n, 0x5678n, 3000n * U);
  console.log(JSON.stringify({
    addresses: a,
    deployCalls: p.calls.length,
    createCalldata: createCalldata(C, a, poolKey, "0x99").length,
    tradeActions: t.actions.map((x) => x.kind),
    tradeCalldata: serializeActions(t.actions).length,
    minOut: t.proposal.minOut.toString(),
  }, null, 2));
}

async function main() {
  let me = process.argv[2], sncastKey = null;
  const command = process.argv[3] || "deploy";
  if (me && !me.startsWith("0x")) {
    const f = process.env.SNCAST_ACCOUNTS || join(homedir(), ".starknet_accounts", "starknet_open_zeppelin_accounts.json");
    if (!existsSync(f)) throw new Error(`No sncast accounts file at ${f}`);
    const all = JSON.parse(readFileSync(f, "utf8"));
    const found = Object.entries(all).map(([net, x]) => (x?.[me] ? { net, ...x[me] } : null)).find((x) => x && /sepolia/i.test(x.net)) || Object.values(all).map((x) => x?.[me]).find(Boolean);
    if (!found) throw new Error(`No sncast account named ${me} in ${f}`);
    sncastKey = found.private_key;
    me = found.address;
  }
  if (!me || !/^0x[0-9a-fA-F]{1,64}$/.test(me) || !["deploy", "prices", "demo", "autonav"].includes(command)) {
    console.log("Usage: node deploy.mjs <sncast account name | Sepolia account address> [prices | demo | autonav]");
    process.exit(1);
  }
  me = hex(BigInt(me));
  const v6 = loadV6();
  const s = state();
  if (s.account && BigInt(s.account) !== BigInt(me)) throw new Error("progress.json in this folder belongs to another account.");
  s.account = me;
  s.salt ||= "0x" + randomBytes(30).toString("hex");
  s.depositorKey ||= hex(newKey());
  s.declared ||= {};
  s.steps ||= {};
  if (process.env.DRY_RUN) return dryRun(me, s, v6);
  save(s);

  const provider = new RpcProvider({ nodeUrl: RPC });
  if (BigInt(await provider.getChainId()) !== SEPOLIA) throw new Error("The network endpoint is not Sepolia.");
  const pk = sncastKey || decryptKeystore(KEYSTORE, await ask("starkli keystore password: ", true));
  const acct = new Account({ provider, address: me, signer: pk });
  console.log(`Using account ${me} on Sepolia`);

  if (command === "prices") {
    const now = await chainNow(provider);
    await send(provider, "Refresh the test prices", () => acct.execute(priceCalls(v6.addresses, now)));
    console.log(`Prices are good for another ${ORACLE.max_staleness / 3600} hours.`);
    return;
  }
  if (command === "demo") return demo(provider, acct, me, pk, s);
  if (command === "autonav") return autonav(provider, me, pk, s);
  return deploy(provider, acct, me, s, loadClasses(), v6);
}

main().catch((e) => {
  console.error("\nStopped: " + (e?.message || e));
  console.error("Run the same command again to continue from where it stopped.");
  process.exit(1);
});
