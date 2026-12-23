import { Account, RpcProvider } from "starknet";
import { loadConfig, redact } from "./config.js";
import { createApi } from "./http.js";
import { GuardianHub } from "./hub.js";
import { GuardianSigner } from "./signer.js";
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
  const hub = new GuardianHub(chain, signer, account, {
    chainId: config.chainId,
    dataDir: config.dataDir,
    maxApprovalLife: config.maxApprovalLife,
    maxAutoNavLife: config.maxAutoNavLife,
    testPragma: config.testPragma,
    testPricePairs: config.testPricePairs,
    guards: config.guards,
  });
  const info = { guardian: signer.toJSON(), factory: "0x" + config.factory.toString(16), chainId: config.chainId };
  createApi(hub, info).listen(config.port, () => console.log(`listening on ${config.port}`));
  if (process.env.RAILWAY_ENVIRONMENT && !process.env.RAILWAY_VOLUME_MOUNT_PATH && !process.env.DATA_DIR)
    console.warn("no Railway volume attached: automatic-NAV consents and disclosures are lost on redeploy");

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
