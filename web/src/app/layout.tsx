import type { Metadata } from "next";
import type { ReactNode } from "react";

import { Header } from "@/components/header";
import { Providers } from "@/components/providers";
import { readConfig } from "@/lib/config";

import "./globals.css";

export const metadata: Metadata = {
  title: "Private Vaults",
  description: "Copy-trading vaults on Starknet: deposit once and follow a leader's trades.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const result = readConfig();

  return (
    <html lang="en">
      <body>
        {result.ok ? (
          <Providers config={result.config}>
            <Header />
            <main className="mx-auto max-w-5xl px-6 py-8">{children}</main>
          </Providers>
        ) : (
          <main className="mx-auto max-w-xl px-6 py-16">
            <h1 className="text-xl font-semibold">Set up the app</h1>
            <p className="mt-2 text-sm text-slate-600">
              Copy <code>.env.example</code> to <code>.env.local</code>, fill it in, and restart the dev
              server.
            </p>
            <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-red-700">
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
