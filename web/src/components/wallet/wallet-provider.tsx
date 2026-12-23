"use client";

import { createStore, getStarknetChainId, isStarknetChain } from "@starknet-io/get-starknet-core";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { WalletAccountV6, type ProviderInterface } from "starknet";

import { toAddress } from "@/lib/felt";

const LAST_WALLET_KEY = "private-vaults:last-wallet";

/**
 * A wallet as starknet.js expects it. get-starknet and starknet.js ship the same wallet-standard
 * types from separately installed copies, so discovered wallets are typed once, here.
 */
export type StarknetWallet = Parameters<typeof WalletAccountV6.connect>[1];

type WalletState = {
  /** Starknet wallets found in the browser. */
  wallets: readonly StarknetWallet[];
  account: WalletAccountV6 | null;
  address: string | null;
  /** Hex chain id the wallet reports, e.g. 0x534e5f5345504f4c4941. */
  chainId: string | null;
  connecting: boolean;
  error: string | null;
  connect: (wallet: StarknetWallet) => Promise<void>;
  disconnect: () => void;
  switchChain: (chainId: string) => Promise<void>;
};

const WalletContext = createContext<WalletState | null>(null);

function walletChainId(wallet: { accounts: readonly { chains: readonly string[] }[] }): string | null {
  const chain = wallet.accounts[0]?.chains.find(isStarknetChain);
  return chain ? getStarknetChainId(chain) : null;
}

export function WalletProvider({ provider, children }: { provider: ProviderInterface; children: ReactNode }) {
  const [wallets, setWallets] = useState<readonly StarknetWallet[]>([]);
  const [account, setAccount] = useState<WalletAccountV6 | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Wallet discovery runs in the browser only.
  useEffect(() => {
    const store = createStore();
    const publish = (found: readonly unknown[]) => setWallets(found as readonly StarknetWallet[]);
    publish(store.getWallets());
    const unsubscribe = store.subscribe(publish);
    const refresh = () => store._refreshInjectedWallets();
    window.addEventListener("load", refresh);
    const refreshTimer = window.setInterval(refresh, 500);
    const stopTimer = window.setTimeout(() => window.clearInterval(refreshTimer), 5_000);
    return () => {
      unsubscribe();
      window.removeEventListener("load", refresh);
      window.clearInterval(refreshTimer);
      window.clearTimeout(stopTimer);
    };
  }, []);

  const attach = useCallback((next: WalletAccountV6) => {
    const nextAddress = next.address ? toAddress(next.address) : null;
    setAccount(nextAddress ? next : null);
    setAddress(nextAddress);
    setChainId(walletChainId(next.walletProvider));
  }, []);

  const connect = useCallback(
    async (wallet: StarknetWallet) => {
      setConnecting(true);
      setError(null);
      try {
        const next = await WalletAccountV6.connect(provider, wallet);
        attach(next);
        if (next.address) window.localStorage.setItem(LAST_WALLET_KEY, wallet.name);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not connect the wallet.");
      } finally {
        setConnecting(false);
      }
    },
    [provider, attach],
  );

  // Reconnect without a prompt to the wallet used last time, if it still allows this app.
  const reconnectTried = useRef(false);
  useEffect(() => {
    if (account || reconnectTried.current) return;
    const last = window.localStorage.getItem(LAST_WALLET_KEY);
    const wallet = last ? wallets.find((w) => w.name === last) : undefined;
    if (!wallet) return;
    // Tried once per page load; the ref also keeps Strict Mode's double effect from asking twice.
    reconnectTried.current = true;
    WalletAccountV6.connectSilent(provider, wallet)
      .then((next) => {
        if (next.address) attach(next);
      })
      .catch(() => window.localStorage.removeItem(LAST_WALLET_KEY));
  }, [wallets, account, provider, attach]);

  // Follow account and network changes made inside the wallet.
  useEffect(() => {
    if (!account) return;
    return account.onChange((change) => {
      if (change.accounts) {
        const first = change.accounts[0];
        if (!first) {
          setAccount(null);
          setAddress(null);
          return;
        }
        setAddress(toAddress(first.address));
      }
      setChainId(walletChainId(account.walletProvider));
    });
  }, [account]);

  const disconnect = useCallback(() => {
    window.localStorage.removeItem(LAST_WALLET_KEY);
    void account?.walletProvider.features["standard:disconnect"]?.disconnect();
    setAccount(null);
    setAddress(null);
    setChainId(null);
  }, [account]);

  const switchChain = useCallback(
    async (target: string) => {
      if (!account) return;
      setError(null);
      try {
        await account.switchStarknetChain(target as Parameters<WalletAccountV6["switchStarknetChain"]>[0]);
        setChainId(walletChainId(account.walletProvider));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not switch network.");
      }
    },
    [account],
  );

  const value = useMemo<WalletState>(
    () => ({
      wallets,
      account,
      address,
      chainId,
      connecting,
      error,
      connect,
      disconnect,
      switchChain,
    }),
    [wallets, account, address, chainId, connecting, error, connect, disconnect, switchChain],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletState {
  const context = useContext(WalletContext);
  if (!context) throw new Error("useWallet must be used inside WalletProvider");
  return context;
}
