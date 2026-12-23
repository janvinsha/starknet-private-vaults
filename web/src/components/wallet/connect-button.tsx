"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui";
import { useWallet } from "@/components/wallet/wallet-provider";
import { shortAddress } from "@/lib/format";

export function ConnectButton() {
  const { wallets, address, connecting, connect, disconnect, error } = useWallet();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // Close the wallet list on a click outside it or on Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (address) {
    return (
      <div className="border-line flex h-9 items-center gap-1 rounded-full border bg-white/80 py-1 pr-1 pl-3 shadow-[0_1px_2px_rgb(0_0_0/0.04)] backdrop-blur-xl">
        <span className="pulse-dot mr-1.5" aria-hidden="true" />
        <span className="text-ink font-mono text-xs">{shortAddress(address)}</span>
        <button
          type="button"
          onClick={disconnect}
          className="text-ink-2 hover:bg-paper hover:text-ink ml-1 h-7 rounded-full px-2.5 text-xs transition-[background-color,color,transform] active:scale-95"
        >
          Disconnect
        </button>
      </div>
    );
  }

  return (
    <div className="relative" ref={box}>
      <Button
        className="h-9 px-4 sm:h-9"
        onClick={() => setOpen((value) => !value)}
        disabled={connecting}
        aria-expanded={open}
      >
        {connecting ? "Connecting…" : "Connect wallet"}
      </Button>
      {open && (
        <div className="border-line bg-surface animate-pop-in absolute right-0 z-30 mt-2 w-[min(16rem,calc(100vw-2rem))] origin-top-right rounded-2xl border p-1.5 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]">
          {wallets.length === 0 ? (
            <p className="text-ink-2 px-3 py-2 text-[13px]">
              No Starknet wallet found. Install a Starknet wallet extension such as Ready (formerly Argent) or
              Braavos, then reload.
            </p>
          ) : (
            <ul>
              {wallets.map((wallet) => (
                <li key={wallet.name}>
                  <button
                    type="button"
                    className="hover:bg-paper flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-colors sm:min-h-10"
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
          {error && <p className="px-3 py-2 text-xs text-red-700">{error}</p>}
        </div>
      )}
    </div>
  );
}
