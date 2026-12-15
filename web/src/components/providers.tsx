"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useContext, useState, type ReactNode } from "react";
import { RpcProvider } from "starknet";

import { WalletProvider } from "@/components/wallet/wallet-provider";
import type { AppConfig } from "@/lib/config";
import { VaultClient } from "@/lib/vault-client";

type AppContextValue = { config: AppConfig; provider: RpcProvider; vault: VaultClient };

const AppContext = createContext<AppContextValue | null>(null);

export function Providers({ config, children }: { config: AppConfig; children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1 } } }),
  );
  const [app] = useState<AppContextValue>(() => {
    const provider = new RpcProvider({ nodeUrl: config.rpcUrl });
    return { config, provider, vault: new VaultClient(config.vaultAddress, provider) };
  });

  return (
    <QueryClientProvider client={queryClient}>
      <AppContext.Provider value={app}>
        <WalletProvider provider={app.provider}>{children}</WalletProvider>
      </AppContext.Provider>
    </QueryClientProvider>
  );
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error("useApp must be used inside Providers");
  return context;
}
