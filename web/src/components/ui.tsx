import type { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

/** Shared style for form labels and legends. */
export const fieldLabel = "mb-1.5 block text-xs font-medium text-ink-2";

/** Text fields and selects: soft grey wells that turn white with a hairline ring on focus. */
export const fieldInput =
  "bg-paper text-ink placeholder:text-muted h-10 w-full rounded-xl border border-transparent px-3.5 outline-none transition-[background-color,border-color,box-shadow] duration-200 hover:bg-paper-2 focus:border-veil/45 focus:bg-surface focus:ring-4 focus:ring-veil/10 sm:h-9";

const buttonBase =
  "inline-flex h-10 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-medium whitespace-nowrap transition-[background-color,color,transform,box-shadow] duration-200 ease-out select-none active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:pointer-events-none disabled:opacity-40 sm:h-9";

/** Classes for the dark pill used by the main action on a page, for buttons and links alike. */
export const buttonPrimary = `${buttonBase} bg-ink text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_1px_2px_rgb(0_0_0/0.12)] hover:bg-black`;

/** Classes for the soft grey pill used by everything else. */
export const buttonSecondary = `${buttonBase} bg-paper text-ink hover:bg-paper-2`;

/** A bordered panel. `flush` drops the body padding so tables can run edge to edge. */
export function Card({
  title,
  children,
  actions,
  flush = false,
  className = "",
}: {
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  return (
    <section
      className={`border-line bg-surface rounded-[22px] border shadow-[0_1px_2px_rgb(0_0_0/0.03)] ${className}`}
    >
      {(title || actions) && (
        <header className="border-line flex h-12 items-center justify-between gap-4 border-b px-5">
          {title && <h2 className="text-ink text-[15px] font-medium tracking-tight">{title}</h2>}
          {actions}
        </header>
      )}
      <div className={flush ? "" : "p-5"}>{children}</div>
    </section>
  );
}

/** A number in tabular figures, followed by its unit. */
export function Amount({ value, unit }: { value: ReactNode; unit?: string }) {
  return (
    <span className="font-mono tabular-nums">
      {value}
      {unit && <span className="text-muted ml-1">{unit}</span>}
    </span>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" };

export function Button({ variant = "primary", className = "", ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={`${variant === "primary" ? buttonPrimary : buttonSecondary} ${className}`}
      {...props}
    />
  );
}

export function AmountInput({
  id,
  label,
  value,
  onChange,
  unit,
  onMax,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit: string;
  onMax?: () => void;
  disabled?: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className={fieldLabel}>
        {label}
      </label>
      <div className="bg-paper hover:bg-paper-2 focus-within:border-veil/45 focus-within:bg-surface focus-within:ring-veil/10 flex h-11 items-center rounded-xl border border-transparent transition-[background-color,border-color,box-shadow] duration-200 focus-within:ring-4">
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.0"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value.replace(",", "."))}
          className="placeholder:text-muted/60 h-full w-full min-w-0 bg-transparent px-3.5 font-mono text-[15px] tabular-nums outline-none"
        />
        {onMax && (
          <button
            type="button"
            onClick={onMax}
            disabled={disabled}
            className="bg-surface text-ink hover:bg-paper-2 mr-1 h-7 rounded-full px-2.5 text-xs font-medium shadow-[0_1px_2px_rgb(0_0_0/0.08)] transition-[background-color,transform] active:scale-95"
          >
            Max
          </button>
        )}
        <span className="text-ink-2 flex h-full items-center pr-3.5 pl-1.5 font-mono text-xs whitespace-nowrap">
          {unit}
        </span>
      </div>
    </div>
  );
}

export function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "warning" | "error" | "success";
  children: ReactNode;
}) {
  const styles = {
    info: { box: "bg-paper text-ink-2", dot: "bg-muted" },
    warning: { box: "bg-amber-50 text-amber-900", dot: "bg-amber-500" },
    error: { box: "bg-red-50 text-red-800", dot: "bg-red-500" },
    success: { box: "bg-[#eef8f1] text-[#14532d]", dot: "bg-good-dot" },
  }[tone];
  return (
    <div
      className={`animate-pop-in flex gap-2.5 rounded-2xl px-4 py-3 text-[13px] leading-relaxed break-words ${styles.box}`}
    >
      <span className={`mt-[7px] size-1.5 shrink-0 rounded-full ${styles.dot}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A checkbox drawn as a pill: grey when off, ink when on, with a tick that pops in. */
export function Chip({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label
      className={`has-focus-visible:outline-ink flex h-10 cursor-pointer items-center gap-2 rounded-full px-3.5 text-sm transition-[background-color,color,transform] duration-200 select-none active:scale-[0.97] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 sm:h-9 ${
        checked ? "bg-ink text-white" : "bg-paper text-ink-2 hover:bg-paper-2 hover:text-ink"
      }`}
    >
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        aria-hidden="true"
        className={`flex size-3.5 items-center justify-center rounded-full border transition-colors ${
          checked ? "border-white bg-white" : "border-line-strong"
        }`}
      >
        <svg
          viewBox="0 0 12 12"
          className={`text-ink size-2.5 transition-[opacity,scale] duration-200 ${checked ? "scale-100 opacity-100" : "scale-50 opacity-0"}`}
        >
          <path
            d="M2.5 6.2 5 8.5l4.5-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {children}
    </label>
  );
}

/**
 * A select drawn like the other fields, with its own chevron and room for it on the right.
 * `wrapperClassName` sets the width; it hugs its options unless told otherwise.
 */
export function Select({
  wrapperClassName = "",
  className = "",
  pill = false,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { wrapperClassName?: string; pill?: boolean }) {
  return (
    <div className={`group/select relative ${wrapperClassName}`}>
      <select
        {...props}
        className={`bg-paper text-ink hover:bg-paper-2 focus:border-veil/45 focus:bg-surface focus:ring-veil/10 h-10 w-full cursor-pointer appearance-none border border-transparent pr-10 pl-3.5 text-sm transition-[background-color,border-color,box-shadow] duration-200 outline-none focus:ring-4 sm:h-9 ${
          pill ? "rounded-full pl-4" : "rounded-xl"
        } ${className}`}
      />
      <svg
        viewBox="0 0 12 12"
        aria-hidden="true"
        className="text-ink-2 pointer-events-none absolute top-1/2 right-3.5 size-3 -translate-y-1/2 transition-transform duration-300 group-focus-within/select:rotate-180"
      >
        <path
          d="M3 4.5 6 7.5l3-3"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
