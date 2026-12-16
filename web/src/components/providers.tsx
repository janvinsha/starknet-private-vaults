"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { RpcProvider } from "starknet";

import { WalletProvider } from "@/components/wallet/wallet-provider";
import type { AppConfig } from "@/lib/config";
import { FactoryClient } from "@/lib/factory-client";
import { VaultClient } from "@/lib/vault-client";

type AppContextValue = {
  config: AppConfig;
  provider: RpcProvider;
  vault: VaultClient;
  factory: FactoryClient | null;
};

const AppContext = createContext<AppContextValue | null>(null);

export function Providers({ config, children }: { config: AppConfig; children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1 } } }),
  );
  const [app] = useState<AppContextValue>(() => {
    const provider = new RpcProvider({ nodeUrl: config.rpcUrl });
    return {
      config,
      provider,
      vault: new VaultClient(config.vaultAddress, provider),
      factory: config.factoryAddress ? new FactoryClient(config.factoryAddress, provider) : null,
    };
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

const VaultScopeContext = createContext<VaultClient | null>(null);

/** Points the vault hooks and forms below it at one vault instead of the app's default. */
export function VaultScope({ address, children }: { address: string; children: ReactNode }) {
  const { provider } = useApp();
  const client = useMemo(() => new VaultClient(address, provider), [address, provider]);
  return <VaultScopeContext.Provider value={client}>{children}</VaultScopeContext.Provider>;
}

/** The vault in scope: the nearest VaultScope, or the app's default vault. */
export function useVaultClient(): VaultClient {
  const scoped = useContext(VaultScopeContext);
  const { vault } = useApp();
  return scoped ?? vault;
}
