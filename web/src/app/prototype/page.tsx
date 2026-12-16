import { redirect } from "next/navigation";

/** The single public demo vault became one vault among many: send old links to the explorer. */
export default function PrototypePage() {
  redirect("/vaults");
}
