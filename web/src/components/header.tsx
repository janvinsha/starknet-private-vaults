"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { LogoMark } from "@/components/logo";
import { useApp } from "@/components/providers";
import { ConnectButton } from "@/components/wallet/connect-button";
import { contractUrl } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/private", label: "Vault" },
  { href: "/leader", label: "Leader" },
  { href: "/prototype", label: "Public demo" },
];

export function Header() {
  const pathname = usePathname();
  const { config } = useApp();

  return (
    <header className="border-line bg-surface border-b">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 px-4 sm:px-6">
        <Link href="/" className="text-ink flex h-12 items-center gap-2 font-semibold">
          <LogoMark className="size-5" />
          Veilfund
        </Link>
        <nav className="-mb-px flex h-12 gap-6">
          {LINKS.map((link) => {
            const active = pathname === link.href;
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center border-b-2 ${
                  active
                    ? "border-accent text-ink font-medium"
                    : "text-ink-2 hover:text-ink border-transparent"
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex h-12 items-center gap-5">
          <a
            href={contractUrl(config.network, config.vaultAddress)}
            target="_blank"
            rel="noreferrer"
            className="text-ink-2 hover:text-ink hidden font-mono text-xs sm:inline"
          >
            {config.network} · {shortAddress(config.vaultAddress)}
          </a>
          <ConnectButton />
        </div>
      </div>
    </header>
  );
}
