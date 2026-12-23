"use client";

import { Notice } from "@/components/ui";
import { useFactoryTerms } from "@/hooks/use-explorer";

/**
 * Shown when the factory prices vaults with the demo NAV verifier. That factory is the Sepolia demo:
 * it runs on a test privacy pool, and the guardian posts NAV until STARK proofs are available.
 */
export function DemoBanner() {
  const terms = useFactoryTerms();
  if (!terms.data?.demoNav) return null;
  return (
    <div className="mb-6">
      <Notice tone="warning">
        Demo on Sepolia. These vaults run on a test privacy pool, and the guardian posts the NAV until
        STARK-proven NAV is available. The contracts are the same ones that run on the real STRK20 pool.
      </Notice>
    </div>
  );
}
