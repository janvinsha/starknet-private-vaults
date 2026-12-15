"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useApp } from "@/components/providers";
import { ConnectButton } from "@/components/wallet/connect-button";
import { contractUrl } from "@/lib/explorer";

const LINKS = [
  { href: "/", label: "Invest" },
  { href: "/leader", label: "Leader" },
];

export function Header() {
  const pathname = usePathname();
  const { config } = useApp();

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-4">
        <div className="flex items-center gap-6">
          <Link href="/" className="text-lg font-semibold text-slate-900">
            Private Vaults
          </Link>
          <nav className="flex gap-1">
            {LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
                  pathname === link.href
                    ? "bg-slate-100 text-slate-900"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-3">
          <a
            href={contractUrl(config.network, config.vaultAddress)}
            target="_blank"
            rel="noreferrer"
            className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 capitalize"
          >
            Starknet {config.network}
          </a>
          <ConnectButton />
        </div>
      </div>
    </header>
  );
}
