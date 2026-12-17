import { join } from "node:path";
import { readGuards } from "./chain.js";
import { loadConfig, redact } from "./config.js";
import { GuardEngine } from "./guards.js";
import { createApi } from "./http.js";
import { StrategyService, type ServiceState } from "./service.js";
import { GuardianSigner } from "./signer.js";
import { JsonStore } from "./store.js";
import type { VaultState } from "./types.js";

/**
 * Entry point for the guardian service. Reading the vault's live holdings needs STRK20 note
 * discovery (the indexer), which is not open to us yet, so `readState` refuses until it is wired
 * and the service signs nothing; everything else runs.
 */
async function main() {
  const config = loadConfig();
  console.log("starting guardian service", redact(config));
  const signer = new GuardianSigner(config.guardianPrivateKey, config.guardianAddress, config.chainId);
  const store = new JsonStore<ServiceState>(join(config.dataDir, "state.json"), { trades: [] });
  // The vault's own limits, read from chain; the guardian's can only be tighter.
  const guards = new GuardEngine(await readGuards(config.rpcUrl, config.vault), config.guards);
  const readState = async (): Promise<VaultState> => {
    throw new Error("live vault state reader not wired: needs STRK20 note discovery");
  };
  const service = new StrategyService(
    {
      vault: config.vault,
      anonymizer: config.anonymizer,
      tradeGuard: config.tradeGuard,
      routers: new Set(config.routers),
      maxApprovalLife: config.maxApprovalLife,
    },
    guards,
    signer,
    store,
    readState,
  );
  createApi(service, { guardian: signer.toJSON(), vault: "0x" + config.vault.toString(16) }, config.apiToken).listen(
    config.port,
    () => console.log(`listening on ${config.port}`),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
