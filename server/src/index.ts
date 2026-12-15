import { join } from "node:path";
import { loadConfig, redact } from "./config.js";
import { GuardEngine } from "./guards.js";
import { createApi } from "./http.js";
import { StrategyService, type ServiceState } from "./service.js";
import { GuardianSigner } from "./signer.js";
import { JsonStore } from "./store.js";
import type { VaultState } from "./types.js";

/**
 * Entry point. Reading the vault's live state needs the STRK20 note source, which is not
 * public yet, so `readState` refuses until it is wired; everything else runs.
 */
async function main() {
  const config = loadConfig();
  console.log("starting strategy server", redact(config));
  const signer = new GuardianSigner(config.guardianPrivateKey);
  const store = new JsonStore<ServiceState>(join(config.dataDir, "state.json"), { trades: [] });
  const guards = new GuardEngine(
    {
      maxNavAge: 86_400n,
      minEpochInterval: 3_600n,
      lossStopBps: 2_000,
      minLeaderStakeBps: 500,
      payoutToleranceBps: 50,
      vaultDepositCap: 0n,
      depositorCap: 0n,
      escapeDelay: 259_200n,
      escapeUnshieldWindow: 172_800n,
    },
    config.guards,
  );
  const readState = async (): Promise<VaultState> => {
    throw new Error("live vault state reader not wired: needs STRK20 note discovery");
  };
  const service = new StrategyService(guards, signer, store, readState);
  createApi(service, { guardianPublicKey: signer.publicKey, vault: config.vault }).listen(
    config.port,
    () => console.log(`listening on ${config.port}`),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
