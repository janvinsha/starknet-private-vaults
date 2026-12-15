"use client";

import { useState } from "react";

import { Button } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { shortAddress } from "@/lib/format";

export function ConnectButton() {
  const { wallets, address, connecting, connect, disconnect, error } = useWallet();
  const [open, setOpen] = useState(false);

  if (address) {
    return (
      <div className="flex items-center gap-2">
        <span className="rounded-lg bg-slate-100 px-3 py-2 font-mono text-sm text-slate-700">
          {shortAddress(address)}
        </span>
        <Button variant="secondary" onClick={disconnect}>
          Disconnect
        </Button>
      </div>
    );
  }

  return (
    <div className="relative">
      <Button onClick={() => setOpen((value) => !value)} disabled={connecting} aria-expanded={open}>
        {connecting ? "Connecting…" : "Connect wallet"}
      </Button>
      {open && (
        <div className="absolute right-0 z-10 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
          {wallets.length === 0 ? (
            <p className="p-2 text-sm text-slate-600">
              No Starknet wallet found. Install a Starknet wallet extension such as Ready (formerly Argent) or
              Braavos, then reload.
            </p>
          ) : (
            <ul>
              {wallets.map((wallet) => (
                <li key={wallet.name}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 rounded-lg p-2 text-left text-sm hover:bg-slate-50"
                    onClick={async () => {
                      setOpen(false);
                      await connect(wallet);
                    }}
                  >
                    {/* Wallet icons are data URIs supplied by the extension. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={wallet.icon} alt="" width={24} height={24} className="rounded" />
                    {wallet.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && <p className="p-2 text-xs text-red-600">{error}</p>}
        </div>
      )}
    </div>
  );
}
