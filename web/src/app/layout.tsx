import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import type { ReactNode } from "react";

import { Header } from "@/components/header";
import { LogoMark } from "@/components/logo";
import { Providers } from "@/components/providers";
import { readConfig } from "@/lib/config";

import "./globals.css";

const sans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-sans",
});
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono" });

export const metadata: Metadata = {
  title: "Veilfund",
  description:
    "Veilfund: private copy-trading vaults on Starknet. Deposit once and follow a leader's trades.",
};

export const viewport: Viewport = {
  themeColor: "#f6f6f3",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const result = readConfig();

  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        {result.ok ? (
          <Providers config={result.config}>
            <Header />
            <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>
          </Providers>
        ) : (
          <main className="mx-auto max-w-xl px-4 py-12 sm:px-6">
            <LogoMark className="size-6" />
            <h1 className="mt-4 text-base font-semibold">The app is not configured</h1>
            <p className="text-ink-2 mt-1">
              Copy <code className="font-mono text-[13px]">.env.example</code> to{" "}
              <code className="font-mono text-[13px]">.env.local</code>, fill it in, and restart the dev
              server.
            </p>
            <ul className="mt-4 space-y-1 border-l-2 border-red-600 pl-3 font-mono text-xs text-red-800">
              {result.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </main>
        )}
      </body>
    </html>
  );
}
