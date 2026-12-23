import Link from "next/link";

import { Card } from "@/components/ui";

const STEPS: { title: string; body: React.ReactNode }[] = [
  {
    title: "Create the vault",
    body: (
      <>
        On{" "}
        <Link href="/create" className="text-ink underline underline-offset-4">
          Create
        </Link>
        , pick the tokens, fees and limits. Save the pool-key file it gives you: it&apos;s the only copy, and
        you need it below.
      </>
    ),
  },
  {
    title: "Lock your stake",
    body: "Put some of your own money in as locked shares. Trading stops while your stake is under the vault's minimum.",
  },
  {
    title: "Register the pool key",
    body: "Load the pool-key file and sign once. This links the vault to Starknet's privacy pool, where it holds its tokens as private notes.",
  },
  {
    title: "Keep the NAV fresh",
    body: "The NAV is what everything in the vault is worth, public balances and private notes together. Deposits need a recent one. Post it yourself, or turn on automatic NAVs and the guardian posts it for you.",
  },
  {
    title: "Show an auditor your holdings",
    body: "Each NAV seals the vault's holdings in a fingerprint on chain that reveals nothing. Get disclosure gives you the amounts and the key that opens that fingerprint. Send the file to your auditor, who checks it on the vault page under Proven performance. Nobody else sees what the vault holds.",
  },
  {
    title: "Pay withdrawals",
    body: "Depositors ask to withdraw and are paid at the next NAV. If payouts stall past the escape delay, they can take their share out in kind.",
  },
];

/** A short walk through running a vault, for a leader who has never done it. */
export function LeadGuide({ open }: { open: boolean }) {
  return (
    <Card>
      <details open={open} className="group">
        <summary className="text-ink cursor-pointer text-sm font-medium">How running a vault works</summary>
        <ol className="mt-4 space-y-3">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-3 text-[13px]">
              <span className="bg-paper text-ink flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs">
                {i + 1}
              </span>
              <span className="text-ink-2">
                <span className="text-ink font-medium">{step.title}.</span> {step.body}
              </span>
            </li>
          ))}
        </ol>
      </details>
    </Card>
  );
}
