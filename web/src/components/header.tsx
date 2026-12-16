"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { LogoMark } from "@/components/logo";
import { useApp } from "@/components/providers";
import { ConnectButton } from "@/components/wallet/connect-button";
import { privateVaultAddress } from "@/lib/deployments";
import { contractUrl } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/vaults", label: "Explore" },
  { href: "/create", label: "Create" },
  { href: "/leader", label: "Lead" },
  { href: "/private", label: "Private vault" },
];

export function Header() {
  const pathname = usePathname();
  const { config } = useApp();
  // The factory once it's live, otherwise the private vault: the contracts this app is built on.
  const headline =
    config.factoryAddress ||
    privateVaultAddress(config.network, process.env.NEXT_PUBLIC_PRIVATE_VAULT_ADDRESS) ||
    config.vaultAddress;
  const [open, setOpen] = useState(false);

  return (
    <header className="border-line bg-surface border-b">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-x-8 px-4 sm:px-6 md:h-12">
        <Link href="/" className="text-ink flex shrink-0 items-center gap-2 font-semibold">
          <LogoMark className="size-5" />
          Veilfund
        </Link>
        <nav className="-mb-px hidden h-12 gap-6 md:flex">
          {LINKS.map((link) => {
            const active = link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center border-b-2 whitespace-nowrap ${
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
        <div className="ml-auto flex items-center gap-3 md:gap-5">
          <a
            href={contractUrl(config.network, headline)}
            target="_blank"
            rel="noreferrer"
            className="text-ink-2 hover:text-ink hidden font-mono text-xs lg:inline"
          >
            {config.network} · {shortAddress(headline)}
          </a>
          <ConnectButton />
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? "Close menu" : "Open menu"}
            className="text-ink hover:bg-paper -mr-2 inline-flex size-10 items-center justify-center rounded-[3px] md:hidden"
          >
            <svg viewBox="0 0 20 20" className="size-5" aria-hidden="true">
              {open ? (
                <path
                  d="M5 5l10 10M15 5L5 15"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />
              ) : (
                <path
                  d="M3 6h14M3 10h14M3 14h14"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />
              )}
            </svg>
          </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-nav" className="border-line border-t md:hidden">
          <ul className="mx-auto max-w-6xl px-2 py-2">
            {LINKS.map((link) => {
              const active = link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
              return (
                <li key={link.href}>
                  <Link
                    onClick={() => setOpen(false)}
                    href={link.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex h-11 items-center rounded-[3px] px-3 text-[15px] ${
                      active ? "bg-accent-wash text-accent-ink font-medium" : "text-ink hover:bg-paper"
                    }`}
                  >
                    {link.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </header>
  );
}
