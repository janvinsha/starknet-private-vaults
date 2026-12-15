/** Pulls the vault's short error string (e.g. 'Vault: slippage exceeded') out of a wallet error. */
export function describeError(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : String(cause);
  const vaultError = text.match(/(Vault|Oracle|ERC20|Pausable|Caller): [A-Za-z0-9 ]+/);
  if (vaultError) return vaultError[0].trim();
  if (/reject|denied|cancel/i.test(text)) return "You declined the request in your wallet.";
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}
