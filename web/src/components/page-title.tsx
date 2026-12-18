import type { ReactNode } from "react";

import { WordsIn } from "@/components/motion";

/** Page heading: the title arrives word by word, then the lead line fades in under it. */
export function PageTitle({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl min-w-0">
        <h1 className="text-ink text-[28px] leading-tight font-normal tracking-[-0.02em] sm:text-[32px]">
          <WordsIn text={title} />
        </h1>
        {children && (
          <p
            className="animate-word-in text-ink-2 mt-2 text-[15px] leading-relaxed"
            style={{ animationDelay: "160ms" }}
          >
            {children}
          </p>
        )}
      </div>
      {action && (
        <div className="animate-word-in shrink-0" style={{ animationDelay: "220ms" }}>
          {action}
        </div>
      )}
    </div>
  );
}
