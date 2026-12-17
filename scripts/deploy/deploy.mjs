// Deploys Veilfund to Sepolia against Starknet's real STRK20 pool. See README.md in this folder.
import { num as num_exports, hash as hash_exports, ec as ec_exports, byteArray as byteArray_exports, CallData, RpcProvider, Account } from "starknet";
import { keccak_256 as keccak_2563 } from "@noble/hashes/sha3.js";
import { scryptSync, createDecipheriv, randomBytes as randomBytes4 } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
var HERE = dirname(fileURLToPath(import.meta.url));
var RPC = process.env.RPC_URL || "https://starknet-sepolia.drpc.org";
var KEYSTORE = process.env.KEYSTORE || join(homedir(), ".starkli-wallets", "keystore.json");
var STATE = join(HERE, "progress.json");
var UDC2 = "0x02ceed65a4bd731034c01113685c831b01c15d7d432f71afb1cf1634b53a2125";
var SEPOLIA = 0x534e5f5345504f4c4941n;
var VOYAGER = "https://sepolia.voyager.online";
// Starknet's own STRK20 privacy pool and shadow-account anonymizer on Sepolia. Nothing here deploys them.
var POOL = "0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91";
var ANONYMIZER = "0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147";
var NAMES = ["MockERC20", "MockPragma", "MockDex", "TradeGuard", "NavReporter", "PrivateVault", "VaultFactory"];
var U = 10n ** 6n;
// Test prices, 8 decimals like Pragma: 1 tUSDC = $1, 1 tWETH = $3,000, 1 tSTRK = $0.50.
var PRICES = { usdc: 100000000n, weth: 300000000000n, strk: 50000000n };
var PAIRS = { usdc: "USDC/USD", weth: "ETH/USD", strk: "STRK/USD" };
var ORACLE = { max_staleness: 2 * 86400, min_sources: 3, sources: 5 };
var DEX_HAIRCUT_BPS = 30;
var GUARD_MAX_SLIPPAGE_BPS = 300;
var DEMO = {
  name: "Veilfund demo: ETH and STRK",
  symbol: "vfDEMO",
  fees: { entry_fee_bps: 50, exit_fee_bps: 50, management_fee_bps: 200 },
  guards: {
    max_nav_age: 86400,
    min_epoch_interval: 3600,
    loss_stop_bps: 2000,
    min_leader_stake_bps: 100,
    payout_tolerance_bps: 50,
    vault_deposit_cap: 0,
    depositor_cap: 0,
    escape_delay: 3 * 86400,
    escape_unshield_window: 2 * 86400,
    max_trade_bps: 2500,
    max_slippage_bps: 100
  },
  mint: 10000n * U,
  stake: 100n * U,
  deposit: 1000n * U
};
var hex = (x) => num_exports.toHex(x);
var str = (s) => BigInt("0x" + Buffer.from(s, "latin1").toString("hex"));
var pos = (...xs) => BigInt(hash_exports.computePoseidonHashOnElements(xs.map((x) => BigInt(x))));
var u256 = (x) => [BigInt(x) & (1n << 128n) - 1n, BigInt(x) >> 128n];
var fromU256 = (r, i = 0) => BigInt(r[i]) + (BigInt(r[i + 1]) << 128n);
var nkHash = (key) => pos(str("PV_NK"), key);
var call = (to, ep, data) => ({ contractAddress: hex(to), entrypoint: ep, calldata: data.map((d) => hex(d)) });
var bytes = (s) => {
  const b = byteArray_exports.byteArrayFromString(s);
  return [b.data.length, ...b.data, b.pending_word, b.pending_word_len];
};
var newKey = () => BigInt("0x" + Buffer.from(ec_exports.starkCurve.utils.randomPrivateKey()).toString("hex"));
function state() {
  return existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
}
function save(s) {
  writeFileSync(STATE, JSON.stringify(s, null, 2), { mode: 384 });
}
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
  const mac = Buffer.from(keccak_2563(Buffer.concat([dk.subarray(16, 32), ct]))).toString("hex");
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
    if (BigInt(hash_exports.computeContractClassHash(C[n].sierra)) !== BigInt(j.class_hash)) throw new Error(`${n}: class hash check failed`);
  }
  return C;
}
var priceCalls = (addrs, now) => ["usdc", "weth", "strk"].map((t) => call(addrs.pragma, "set_response", [str(PAIRS[t]), PRICES[t], 8, now, ORACLE.sources, 1]));
// Test tokens, a mock Pragma and a mock DEX, the shared trade guard and NAV reporter, a guardian
// account for the demo vault, and the factory, all in one multicall.
function plan(me, C, s, accountClass, now) {
  const addrs = { pool: POOL, anonymizer: ANONYMIZER }, calls = [];
  const add = (key, classHash, i, ctor) => {
    const salt = hex(pos(BigInt(s.salt), i));
    const data = ctor.map((x) => BigInt(x));
    const uniqueSalt = ec_exports.starkCurve.pedersen(BigInt(me), BigInt(salt));
    addrs[key] = hex(hash_exports.calculateContractAddressFromHash(uniqueSalt, classHash, data, UDC2));
    calls.push(call(UDC2, "deploy_contract", [classHash, salt, 1, data.length, ...data]));
  };
  const compile = (name, args) => new CallData(C[name].abi).compile("constructor", args);
  add("usdc", C.MockERC20.class_hash, 1, [...bytes("Test USDC"), ...bytes("tUSDC"), 6]);
  add("weth", C.MockERC20.class_hash, 2, [...bytes("Test WETH"), ...bytes("tWETH"), 18]);
  add("strk", C.MockERC20.class_hash, 3, [...bytes("Test STRK"), ...bytes("tSTRK"), 18]);
  add("pragma", C.MockPragma.class_hash, 4, []);
  calls.push(...priceCalls(addrs, now));
  const oracle = { pragma: addrs.pragma, max_staleness: ORACLE.max_staleness, min_sources: ORACLE.min_sources };
  const feeds = ["usdc", "weth", "strk"].map((t) => ({ token: addrs[t], pair_id: str(PAIRS[t]) }));
  add("dex", C.MockDex.class_hash, 5, compile("MockDex", { oracle, feeds, haircut_bps: DEX_HAIRCUT_BPS }));
  add("tradeGuard", C.TradeGuard.class_hash, 6, compile("TradeGuard", { oracle, feeds, max_slippage_bps: GUARD_MAX_SLIPPAGE_BPS }));
  add("navReporter", C.NavReporter.class_hash, 7, compile("NavReporter", { pool: POOL }));
  add("factory", C.VaultFactory.class_hash, 8, compile("VaultFactory", {
    config: {
      vault_class_hash: C.PrivateVault.class_hash,
      pool: POOL,
      anonymizer: ANONYMIZER,
      trade_guard: addrs.tradeGuard,
      nav_reporter: addrs.navReporter,
      oracle,
      routers: [addrs.dex],
      tokens: feeds
    }
  }));
  // The guardian co-signs the demo vault's pool transactions. It is an account of the same kind as
  // yours, with a fresh key that stays in this folder.
  add("guardian", accountClass, 9, [ec_exports.starkCurve.getStarkKey(hex(s.guardianKey))]);
  calls.push(call(addrs.usdc, "mint", [me, ...u256(DEMO.mint)]));
  return { addrs, calls };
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
  const sel = BigInt(hash_exports.getSelectorFromName("VaultCreated"));
  const ev = (r.events || r.value?.events || []).find((e) => BigInt(e.from_address) === BigInt(factory) && BigInt(e.keys[0]) === sel);
  if (!ev) throw new Error("The create transaction has no VaultCreated event.");
  return hex(ev.keys[1]);
}
// The guardian must be an account whose signatures are a plain [r, s], deployed from a public key.
async function accountClassOf(provider, me) {
  const classHash = await provider.getClassHashAt(me);
  const cls = await provider.getClassByHash(classHash);
  const abi = typeof cls.abi === "string" ? JSON.parse(cls.abi) : cls.abi;
  const ctor = (abi || []).find((e) => e.type === "constructor");
  const ok = ctor && ctor.inputs.length === 1 && ctor.inputs[0].type === "core::felt252";
  const signs = (abi || []).some((e) => e.type === "interface" && e.items?.some((f) => f.name === "is_valid_signature"));
  if (!ok || !signs) throw new Error(`Your account's class ${hex(classHash)} is not a plain public-key account, so it can't be reused for the guardian.`);
  return hex(classHash);
}
function writeFiles(s, me) {
  const a = s.addresses;
  writeFileSync(join(HERE, "pool-key.json"), JSON.stringify({
    warning: "This key opens every note the demo vault holds in the STRK20 pool. Keep it offline. Only you and the guardian service should hold it. If both copies are lost, the vault's funds cannot be moved.",
    vault_name: DEMO.name,
    vault: a.vault,
    network: "sepolia",
    pool_key: hex(s.poolKey),
    nullifier_key_hash: hex(nkHash(s.poolKey))
  }, null, 2), { mode: 384 });
  writeFileSync(join(HERE, "guardian.env"), [
    "# Settings for the guardian service (server/) for the demo vault. Keep this file private.",
    `STARKNET_RPC_URL=${RPC}`,
    "CHAIN_ID=SN_SEPOLIA",
    `VAULT_ADDRESS=${a.vault}`,
    `ANONYMIZER_ADDRESS=${a.anonymizer}`,
    `TRADE_GUARD_ADDRESS=${a.tradeGuard}`,
    `ROUTER_ADDRESSES=${a.dex}`,
    `GUARDIAN_ADDRESS=${a.guardian}`,
    `GUARDIAN_PRIVATE_KEY=${hex(s.guardianKey)}`,
    `API_TOKEN=${s.apiToken}`,
    ""
  ].join("\n"), { mode: 384 });
}
async function main() {
  let me = process.argv[2], sncastKey = null;
  const command = process.argv[3] || "deploy";
  if (me && !me.startsWith("0x")) {
    const f = process.env.SNCAST_ACCOUNTS || join(homedir(), ".starknet_accounts", "starknet_open_zeppelin_accounts.json");
    if (!existsSync(f)) throw new Error(`No sncast accounts file at ${f}`);
    const all = JSON.parse(readFileSync(f, "utf8"));
    const found = Object.entries(all).map(([net, a]) => a?.[me] ? { net, ...a[me] } : null).find((x) => x && /sepolia/i.test(x.net)) || Object.values(all).map((a) => a?.[me]).find(Boolean);
    if (!found) throw new Error(`No sncast account named ${me} in ${f}`);
    sncastKey = found.private_key;
    me = found.address;
  }
  if (!me || !/^0x[0-9a-fA-F]{1,64}$/.test(me) || !["deploy", "prices"].includes(command)) {
    console.log("Usage: node deploy.mjs <sncast account name | Sepolia account address> [prices]");
    process.exit(1);
  }
  const C = loadClasses();
  if (process.env.DRY_RUN) {
    const s = { salt: "0x1234", guardianKey: newKey() };
    const p = plan(me, C, s, "0x5b4b537eaa2399e3aa99c4e2e0208ebd6c71bc1467938cd52c798c601e43564", 1700000000);
    const create = new CallData(C.VaultFactory.abi).compile("create_vault", { params: { name: DEMO.name, symbol: DEMO.symbol, asset: p.addrs.usdc, tokens: [p.addrs.weth, p.addrs.strk], guardian: p.addrs.guardian, nullifier_key_hash: nkHash(newKey()), fee_config: DEMO.fees, guards: DEMO.guards, salt: "0x99" } });
    console.log(JSON.stringify({ addrs: p.addrs, calls: p.calls.length, factoryCalldata: p.calls.find((c) => c.calldata[0] === hex(C.VaultFactory.class_hash)).calldata.length, createCalldata: create.length }, null, 2));
    return;
  }
  const provider = new RpcProvider({ nodeUrl: RPC });
  if (BigInt(await provider.getChainId()) !== SEPOLIA) throw new Error("The network endpoint is not Sepolia.");
  const pk = sncastKey || decryptKeystore(KEYSTORE, await ask("starkli keystore password: ", true));
  const acct = new Account({ provider, address: me, signer: pk });
  console.log(`Using account ${me} on Sepolia`);
  let s = state();
  if (s.account && BigInt(s.account) !== BigInt(me)) s = {};
  s.account = me;
  s.salt ||= "0x" + randomBytes4(30).toString("hex");
  s.guardianKey ||= hex(newKey());
  s.poolKey ||= hex(newKey());
  s.apiToken ||= randomBytes4(32).toString("hex");
  s.vaultSalt ||= "0x" + randomBytes4(30).toString("hex");
  s.declared ||= {};
  s.steps ||= {};
  save(s);

  if (command === "prices") {
    if (!s.addresses?.pragma) throw new Error("Nothing deployed yet from this folder.");
    const now = (await provider.getBlockWithTxHashes("latest")).timestamp;
    await send(provider, "Refresh the test prices", () => acct.execute(priceCalls(s.addresses, now)));
    console.log(`Prices are good for another ${ORACLE.max_staleness / 3600} hours.`);
    return;
  }

  console.log(`\n1. Publishing the ${NAMES.length} contracts (ones already on Sepolia are skipped)`);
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

  console.log("\n2. Checking the real STRK20 contracts on Sepolia");
  console.log(`  STRK20 pool: class ${hex(await provider.getClassHashAt(POOL))}`);
  console.log(`  Shadow-account anonymizer: class ${hex(await provider.getClassHashAt(ANONYMIZER))}`);
  s.accountClass ||= await accountClassOf(provider, me);
  save(s);

  console.log("\n3. Deploying the factory, the shared trade guard and NAV reporter, test tokens and prices");
  const now = (await provider.getBlockWithTxHashes("latest")).timestamp;
  const { addrs, calls } = plan(me, C, s, s.accountClass, now);
  s.addresses = { ...addrs, ...(s.addresses?.vault ? { vault: s.addresses.vault } : {}) };
  save(s);
  if (!s.steps.deploy) {
    s.steps.deploy = await send(provider, "Deploy everything in one transaction", () => acct.execute(calls));
    save(s);
  }

  console.log("\n4. Opening a demo vault from your account, so you are its leader");
  if (!s.steps.create) {
    const params = new CallData(C.VaultFactory.abi).compile("create_vault", {
      params: {
        name: DEMO.name,
        symbol: DEMO.symbol,
        asset: addrs.usdc,
        tokens: [addrs.weth, addrs.strk],
        guardian: addrs.guardian,
        nullifier_key_hash: nkHash(s.poolKey),
        fee_config: DEMO.fees,
        guards: DEMO.guards,
        salt: s.vaultSalt
      }
    });
    s.steps.create = await send(provider, `Create "${DEMO.name}"`, () => acct.execute([{ contractAddress: addrs.factory, entrypoint: "create_vault", calldata: params }]));
    save(s);
  }
  if (!s.addresses.vault) {
    s.addresses.vault = await createdVault(provider, addrs.factory, s.steps.create);
    save(s);
  }
  const vault = s.addresses.vault;
  writeFiles(s, me);
  if (!s.steps.stake) {
    const shares = fromU256(await read(provider, vault, "preview_deposit", u256(DEMO.stake)));
    s.steps.stake = await send(provider, "Lock 100 tUSDC as your leader stake", () => acct.execute([
      call(addrs.usdc, "approve", [vault, ...u256(DEMO.stake)]),
      call(vault, "deposit_leader_stake", [...u256(DEMO.stake), ...u256(shares * 99n / 100n)])
    ]));
    save(s);
  }
  if (!s.steps.deposit) {
    const shares = fromU256(await read(provider, vault, "preview_deposit", u256(DEMO.deposit)));
    s.steps.deposit = await send(provider, "Deposit 1,000 tUSDC", () => acct.execute([
      call(addrs.usdc, "approve", [vault, ...u256(DEMO.deposit)]),
      call(vault, "deposit", [...u256(DEMO.deposit), me, ...u256(shares * 99n / 100n)])
    ]));
    save(s);
  }
  if (!s.steps.snapshot) {
    s.steps.snapshot = await send(provider, "Take the first NAV snapshot", () => acct.execute([call(vault, "snapshot", [])]));
    save(s);
  }

  console.log("\n5. Checking");
  const infra = await read(provider, addrs.factory, "infrastructure");
  const wired = [POOL, ANONYMIZER, addrs.tradeGuard, addrs.navReporter].every((x, i) => BigInt(infra[i]) === BigInt(x));
  console.log(`  Factory uses the real pool and anonymizer: ${wired ? "yes" : "NO, got " + infra.join(", ")}`);
  console.log(`  Vaults in the factory: ${BigInt((await read(provider, addrs.factory, "vault_count"))[0])}`);
  console.log(`  Demo vault is from the factory: ${BigInt((await read(provider, addrs.factory, "is_vault", [vault]))[0]) === 1n ? "yes" : "NO"}`);
  console.log(`  Demo vault leader is you: ${BigInt((await read(provider, vault, "leader"))[0]) === BigInt(me) ? "yes" : "NO"}`);
  console.log(`  Demo vault guardian: ${BigInt((await read(provider, vault, "guardian"))[0]) === BigInt(addrs.guardian) ? "the new guardian account" : "NOT the guardian account"}`);
  console.log(`  Demo vault's tUSDC, not yet shielded into pool notes: ${Number(fromU256(await read(provider, addrs.usdc, "balance_of", [vault]))) / 1e6}`);
  console.log(`  Demo vault's proven NAV: ${Number(fromU256(await read(provider, vault, "total_assets"))) / 1e6} tUSDC (0 until the first NAV proof)`);
  const snap = await read(provider, vault, "latest_snapshot");
  console.log(`  Latest snapshot epoch: ${BigInt(snap[0])} (its NAV proof waits on the prover)`);

  console.log("\nAll done. Contracts:");
  for (const [k, v] of Object.entries(s.addresses)) console.log(`  ${k}: ${VOYAGER}/contract/${v}`);
  console.log("\nFor the web app's .env.local:");
  console.log(`  NEXT_PUBLIC_STARKNET_RPC_URL=${RPC}`);
  console.log("  NEXT_PUBLIC_STARKNET_NETWORK=sepolia");
  console.log(`  NEXT_PUBLIC_VAULT_FACTORY_ADDRESS=${addrs.factory}`);
  console.log("  NEXT_PUBLIC_TEST_FAUCET=true");
  console.log(`\nThe demo vault's pool key is in ${join(HERE, "pool-key.json")}`);
  console.log(`The guardian service settings are in ${join(HERE, "guardian.env")}`);
  console.log("Both files and progress.json hold private keys: keep them on this machine and out of chats.");
  console.log(`The test prices expire after ${ORACLE.max_staleness / 3600} hours; refresh them with: node deploy.mjs ${process.argv[2]} prices`);
  console.log("\nPaste this output back in the chat.");
}
main().catch((e) => {
  console.error("\nStopped: " + (e?.message || e));
  console.error("Run the same command again to continue from where it stopped.");
  process.exit(1);
});
