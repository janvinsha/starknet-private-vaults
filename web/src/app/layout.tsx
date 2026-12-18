import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import type { ReactNode } from "react";

import { DemoBanner } from "@/components/demo-banner";
import { Header } from "@/components/header";
import { LogoMark } from "@/components/logo";
import { Providers } from "@/components/providers";
import { readConfig } from "@/lib/config";

import "./globals.css";

const sans = Inter({ subsets: ["latin"], variable: "--font-inter" });
const mono = Geist_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: "Veilfund",
  description:
    "Veilfund: private copy-trading vaults on Starknet. Deposit once and follow a leader's trades.",
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const result = readConfig();

  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        {result.ok ? (
          <Providers config={result.config}>
            <Header />
            <main id="main" className="lg:pl-[248px]">
              <div className="mx-auto max-w-[1080px] px-5 pt-6 pb-24 sm:px-8 lg:pt-32 lg:pr-12">
                <DemoBanner />
                {children}
              </div>
            </main>
          </Providers>
        ) : (
          <main className="mx-auto max-w-xl px-4 py-12 sm:px-6">
            <LogoMark className="size-6" />
            <h1 className="mt-4 text-base font-medium tracking-tight">The app is not configured</h1>
            <p className="text-ink-2 mt-1">
              Copy <code className="font-mono text-[13px]">.env.example</code> to{" "}
              <code className="font-mono text-[13px]">.env.local</code>, fill it in, and restart the dev
              server.
            </p>
            <ul className="mt-4 space-y-1 rounded-2xl bg-red-50 px-4 py-3 font-mono text-xs text-red-800">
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
