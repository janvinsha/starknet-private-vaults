import type { ButtonHTMLAttributes, ReactNode } from "react";

/** Shared style for form labels and legends. */
export const fieldLabel = "mb-1.5 block text-xs font-medium text-ink-2";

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
    <section className={`border-line bg-surface rounded-[3px] border ${className}`}>
      {(title || actions) && (
        <header className="border-line flex h-10 items-center justify-between gap-4 border-b px-4">
          {title && <h2 className="text-ink text-[13px] font-semibold">{title}</h2>}
          {actions}
        </header>
      )}
      <div className={flush ? "" : "p-4"}>{children}</div>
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
  const styles =
    variant === "primary"
      ? "bg-accent text-white hover:bg-accent-ink disabled:bg-line disabled:text-muted"
      : "border border-line-strong bg-surface text-ink hover:bg-paper disabled:text-muted";
  return (
    <button
      type="button"
      className={`focus-visible:outline-accent inline-flex h-10 items-center justify-center rounded-[3px] px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed sm:h-9 ${styles} ${className}`}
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
      <div className="border-line-strong bg-surface focus-within:border-accent focus-within:ring-accent flex h-10 items-center rounded-[3px] border focus-within:ring-1">
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.0"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value.replace(",", "."))}
          className="placeholder:text-muted/50 h-full w-full min-w-0 bg-transparent px-3 font-mono text-[15px] tabular-nums outline-none"
        />
        {onMax && (
          <button
            type="button"
            onClick={onMax}
            disabled={disabled}
            className="text-accent hover:text-accent-ink h-full px-3 text-xs font-medium"
          >
            Max
          </button>
        )}
        <span className="border-line text-muted flex h-full items-center border-l px-3 font-mono text-xs whitespace-nowrap">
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
    info: "border-line-strong bg-paper text-ink-2",
    warning: "border-amber-600 bg-amber-50 text-amber-900",
    error: "border-red-600 bg-red-50 text-red-800",
    success: "border-accent bg-accent-wash text-accent-ink",
  }[tone];
  return <div className={`border-l-2 px-3 py-2 text-[13px] break-words ${styles}`}>{children}</div>;
}
