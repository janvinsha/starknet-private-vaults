"use client";

import { useState } from "react";

import { Button } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { shortAddress } from "@/lib/format";

export function ConnectButton() {
  const {
    wallets,
    address,
    connecting,
    connect,
    disconnect,
    error,
    testAccount,
    usingTestAccount,
    connectTestAccount,
  } = useWallet();
  const [open, setOpen] = useState(false);

  if (address) {
    return (
      <div className="flex items-center gap-3">
        {usingTestAccount && (
          <span className="border-line-strong text-ink-2 rounded-[3px] border px-1.5 py-0.5 text-[11px]">
            Test account
          </span>
        )}
        <span className="text-ink font-mono text-xs">{shortAddress(address)}</span>
        <button
          type="button"
          onClick={disconnect}
          className="text-ink-2 hover:text-ink text-xs underline-offset-2 hover:underline"
        >
          Disconnect
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <Button
        className="h-8 px-3"
        onClick={() => setOpen((value) => !value)}
        disabled={connecting}
        aria-expanded={open}
      >
        {connecting ? "Connecting…" : "Connect wallet"}
      </Button>
      {open && (
        <div className="border-line bg-surface absolute right-0 z-30 mt-1 w-64 rounded-[3px] border py-1 shadow-[0_4px_12px_rgb(0_0_0/0.08)]">
          {wallets.length === 0 ? (
            <p className="text-ink-2 px-3 py-2 text-[13px]">
              No Starknet wallet found on this page. Install or unlock Ready (formerly Argent X) or Braavos,
              then reload.
            </p>
          ) : (
            <ul>
              {wallets.map((wallet) => (
                <li key={wallet.name}>
                  <button
                    type="button"
                    className="hover:bg-paper flex w-full items-center gap-2.5 px-3 py-2 text-left"
                    onClick={async () => {
                      setOpen(false);
                      await connect(wallet);
                    }}
                  >
                    {/* Wallet icons are data URIs supplied by the extension. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={wallet.icon} alt="" width={20} height={20} />
                    {wallet.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {testAccount?.enabled && (
            <button
              type="button"
              className="border-line hover:bg-paper w-full border-t px-3 py-2 text-left text-[13px]"
              onClick={() => {
                setOpen(false);
                connectTestAccount();
              }}
            >
              Use local test account
              <span className="text-muted block font-mono text-[11px]">
                {shortAddress(testAccount.address)}
              </span>
            </button>
          )}
          {error && <p className="px-3 py-2 text-xs text-red-700">{error}</p>}
        </div>
      )}
    </div>
  );
}
