"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { LogoMark } from "@/components/logo";
import { PulseDot } from "@/components/motion";
import { useApp } from "@/components/providers";
import { ConnectButton } from "@/components/wallet/connect-button";
import { STRK20_CONTRACTS } from "@/lib/strk20";
import { contractUrl } from "@/lib/explorer";
import { shortAddress } from "@/lib/format";

const LINKS = [
  { href: "/", label: "Overview", hint: "How Veilfund works" },
  { href: "/vaults", label: "Explore", hint: "Every vault, by proven return" },
  { href: "/create", label: "Create", hint: "Open a vault and lead it" },
  { href: "/leader", label: "Lead", hint: "The vaults you lead" },
  { href: "/statements", label: "Statements", hint: "Rebuild any depositor's statement" },
];

const isActive = (pathname: string, href: string) =>
  href === "/" ? pathname === "/" : pathname.startsWith(href);

/** The app frame: a quiet sidebar on wide screens, a top bar with a menu on narrow ones. */
export function Header() {
  const pathname = usePathname();
  const { config } = useApp();
  // The factory once it's live, otherwise the STRK20 pool the vaults hold their notes in.
  const headline = config.factoryAddress || STRK20_CONTRACTS[config.network].pool;
  const networkName = config.network === "mainnet" ? "Starknet mainnet" : "Starknet Sepolia";
  const [menu, setMenu] = useState<{ open: boolean; path: string }>({ open: false, path: pathname });
  const [scrolled, setScrolled] = useState(false);
  // The menu closes by itself when the page changes.
  const open = menu.open && menu.path === pathname;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const brand = (
    <Link
      href="/"
      className="text-ink group flex shrink-0 items-center gap-2.5 text-[15px] font-semibold tracking-tight"
    >
      <LogoMark className="size-6 transition-transform duration-500 ease-[var(--ease-spring)] group-hover:-rotate-6 group-active:scale-90" />
      Veilfund
    </Link>
  );

  return (
    <>
      {/* Wide screens: a fixed column on the left. */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col px-10 py-10 lg:flex">
        {brand}
        <nav aria-label="Sections" className="mt-24">
          <ul className="space-y-1">
            {LINKS.map((link) => {
              const active = isActive(pathname, link.href);
              return (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    aria-current={active ? "page" : undefined}
                    className={`group relative block py-1.5 pl-4 text-[15px] transition-colors duration-200 ${
                      active ? "text-ink font-medium" : "text-muted hover:text-ink"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`bg-veil absolute top-2.5 left-0 h-4 w-[3px] origin-center rounded-full transition-[opacity,scale] duration-300 ease-[var(--ease-spring)] ${
                        active
                          ? "scale-y-100 opacity-100"
                          : "scale-y-0 opacity-0 group-hover:scale-y-50 group-hover:opacity-40"
                      }`}
                    />
                    {link.label}
                    <span
                      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-[var(--ease-out-soft)] ${
                        active
                          ? "grid-rows-[1fr] opacity-100"
                          : "grid-rows-[0fr] opacity-0 group-hover:grid-rows-[1fr] group-hover:opacity-100"
                      }`}
                    >
                      <span className="text-muted overflow-hidden text-xs font-normal">{link.hint}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="mt-auto space-y-2">
          <p className="text-ink-2 flex items-center gap-2.5 text-[13px]">
            <PulseDot />
            {networkName}
          </p>
          <a
            href={contractUrl(config.network, headline)}
            target="_blank"
            rel="noreferrer"
            className="text-muted hover:text-ink block font-mono text-xs transition-colors"
          >
            {config.factoryAddress ? "factory" : "pool"} {shortAddress(headline)} ↗
          </a>
        </div>
      </aside>

      {/* Wide screens: the wallet sits top right and floats over the page. */}
      <div className="fixed top-8 right-8 z-40 hidden lg:block">
        <ConnectButton />
      </div>

      {/* Narrow screens: a sticky bar with a menu. */}
      <header
        className={`sticky top-0 z-40 border-b backdrop-blur-xl transition-[background-color,border-color] duration-300 lg:hidden ${
          scrolled || open ? "border-line bg-white/85" : "border-transparent bg-white/0"
        }`}
      >
        <div className="flex h-14 items-center gap-3 px-5">
          {brand}
          <div className="ml-auto flex items-center gap-2">
            <ConnectButton />
            <button
              type="button"
              onClick={() => setMenu({ open: !open, path: pathname })}
              aria-expanded={open}
              aria-controls="mobile-nav"
              aria-label={open ? "Close menu" : "Open menu"}
              className="bg-paper text-ink hover:bg-paper-2 -mr-1 inline-flex size-10 shrink-0 items-center justify-center rounded-full transition-[background-color,transform] active:scale-95"
            >
              <span className="relative block h-3 w-4" aria-hidden="true">
                <span
                  className={`bg-ink absolute left-0 h-[1.5px] w-4 rounded-full transition-[top,rotate] duration-300 ease-[var(--ease-out-soft)] ${
                    open ? "top-[5px] rotate-45" : "top-0.5"
                  }`}
                />
                <span
                  className={`bg-ink absolute left-0 h-[1.5px] w-4 rounded-full transition-[top,rotate] duration-300 ease-[var(--ease-out-soft)] ${
                    open ? "top-[5px] -rotate-45" : "top-[8.5px]"
                  }`}
                />
              </span>
            </button>
          </div>
        </div>
        {open && (
          <nav id="mobile-nav" aria-label="Sections" className="border-line border-t">
            <ul className="space-y-0.5 px-3 py-3">
              {LINKS.map((link, i) => {
                const active = isActive(pathname, link.href);
                return (
                  <li key={link.href} className="animate-word-in" style={{ animationDelay: `${i * 35}ms` }}>
                    <Link
                      href={link.href}
                      onClick={() => setMenu({ open: false, path: pathname })}
                      aria-current={active ? "page" : undefined}
                      className={`flex h-12 items-center justify-between gap-3 rounded-2xl px-3 text-[17px] transition-colors ${
                        active ? "bg-paper text-ink font-medium" : "text-ink-2 hover:bg-paper hover:text-ink"
                      }`}
                    >
                      {link.label}
                      <span className="text-muted truncate text-xs font-normal">{link.hint}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <a
              href={contractUrl(config.network, headline)}
              target="_blank"
              rel="noreferrer"
              className="text-ink-2 border-line flex items-center gap-2.5 border-t px-6 py-4 text-[13px]"
            >
              <PulseDot />
              {networkName}
              <span className="text-muted ml-auto font-mono text-xs">{shortAddress(headline)} ↗</span>
            </a>
          </nav>
        )}
      </header>
    </>
  );
}
