import { Account, RpcProvider } from "starknet";
import { MongoClient } from "mongodb";
import { loadConfig, mongoDbName, redact } from "./config.js";
import { createApi } from "./http.js";
import { GuardianHub } from "./hub.js";
import { GuardianSigner } from "./signer.js";
import { fileStores, mongoStores, type StoreCollection, type StoreFactory } from "./store.js";
import { ChainReader } from "./vaults.js";

/** The hosted guardian: one service for every vault the configured factory creates. */
async function main() {
  const config = loadConfig();
  console.log("starting guardian service", redact(config));
  const provider = new RpcProvider({ nodeUrl: config.rpcUrl });
  const chain = new ChainReader(provider, config.factory);
  const [guardian] = await chain.call(config.factory, "guardian").catch(() => [undefined]);
  if (guardian !== config.guardianAddress)
    console.warn("warning: the factory does not name this guardian; its vaults will refuse its signatures");
  const signer = new GuardianSigner(config.guardianPrivateKey, config.guardianAddress, config.chainId);
  const account = new Account({
    provider,
    address: "0x" + config.guardianAddress.toString(16),
    signer: "0x" + config.guardianPrivateKey.toString(16),
  });
  let stores: StoreFactory = fileStores(config.dataDir);
  if (config.mongoUri) {
    const client = new MongoClient(config.mongoUri);
    await client.connect();
    const db = client.db(mongoDbName(config));
    await db.command({ ping: 1 });
    stores = mongoStores(db.collection("guardian_state") as unknown as StoreCollection);
    console.log(`saving guardian state in MongoDB database "${db.databaseName}"`);
  }
  const hub = new GuardianHub(chain, signer, account, {
    chainId: config.chainId,
    dataDir: config.dataDir,
    stores,
    maxApprovalLife: config.maxApprovalLife,
    maxAutoNavLife: config.maxAutoNavLife,
    testPragma: config.testPragma,
    testPricePairs: config.testPricePairs,
    guards: config.guards,
  });
  const info = {
    guardian: signer.toJSON(),
    factory: "0x" + config.factory.toString(16),
    chainId: config.chainId,
    // Where approvals and disclosures are kept, so anyone can check they survive a redeploy.
    storage: config.mongoUri ? "mongodb" : "file",
  };
  createApi(hub, info).listen(config.port, () => console.log(`listening on ${config.port}`));
  if (process.env.RAILWAY_ENVIRONMENT && !config.mongoUri && !process.env.RAILWAY_VOLUME_MOUNT_PATH && !process.env.DATA_DIR)
    console.warn("no MONGODB_URI or Railway volume: automatic-NAV consents and disclosures are lost on redeploy");

  // Automatic NAVs: check every vault whose leader turned them on, now and then on a timer.
  let checking = false;
  const check = async () => {
    if (checking) return;
    checking = true;
    await hub.keepAllFresh().finally(() => (checking = false));
  };
  void check();
  setInterval(() => void check(), config.autoNavCheckSeconds * 1000);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
