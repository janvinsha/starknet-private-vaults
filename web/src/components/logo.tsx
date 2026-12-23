/**
 * The app's mark: a coin, half in plain view and half behind a violet veil, for holdings
 * that stay private while the proven value is public. Drawn the same as app/icon.svg.
 * Inside a `group`, hovering the group slides the veil a little further across.
 */
export function LogoMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#161616" />
      <path d="M16 7a9 9 0 0 0 0 18z" fill="#ffffff" />
      <path
        d="M17.25 7.09a9 9 0 0 1 0 17.82z"
        fill="#8577ff"
        className="transition-transform duration-500 ease-[var(--ease-spring)] [transform-box:fill-box] group-hover:-translate-x-[2.5px]"
      />
    </svg>
  );
}
