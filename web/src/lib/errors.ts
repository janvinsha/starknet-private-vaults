/** Pulls the contract's short error (e.g. 'Vault: NAV is stale') out of a wallet error. */
export function describeError(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : String(cause);
  const contractError = text.match(/(Vault|Factory|Policy|Guard|Prices|ERC20|Nav): [A-Za-z0-9 ,-]+/);
  if (contractError) return contractError[0].trim();
  if (/reject|denied|cancel/i.test(text)) return "You declined the request in your wallet.";
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}
