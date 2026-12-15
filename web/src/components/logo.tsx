/** The app's mark, drawn the same as the favicon in app/icon.svg. */
export function LogoMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="5" fill="#17181a" />
      <rect x="7" y="7" width="12" height="12" fill="none" stroke="#ffffff" strokeWidth="2" />
      <rect x="13" y="13" width="12" height="12" fill="#4aa37f" />
    </svg>
  );
}
