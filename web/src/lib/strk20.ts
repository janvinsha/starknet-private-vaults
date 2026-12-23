import type { NetworkName } from "./config";

/** Live STRK20 contracts, from the STRK20 docs' contract address page (checked September 2026). */
export const STRK20_CONTRACTS: Record<NetworkName, { pool: string; shadowAnonymizer: string | null }> = {
  sepolia: {
    pool: "0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91",
    shadowAnonymizer: "0x010a2285310c107c731d997afc147afb7495daff6397c2d242133d9fe8d9b147",
  },
  mainnet: {
    pool: "0x040337b1af3c663e86e333bab5a4b28da8d4652a15a69beee2b677776ffe812a",
    shadowAnonymizer: null,
  },
};
