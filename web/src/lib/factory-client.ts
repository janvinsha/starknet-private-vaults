import { CallData, Contract, byteArray, hash, type Call, type ProviderInterface } from "starknet";

import { VAULT_FACTORY_ABI } from "@/lib/abi/vault-factory";
import { toAddress, type FeeConfig } from "@/lib/vault-client";

/** Mirrors the caps in src/constants.cairo and the checks in VaultFactory.create_vault. */
export const FACTORY_LIMITS = {
  maxFeeBps: 500,
  maxSlippageBps: 1_000,
  maxNameLength: 64,
  maxSymbolLength: 16,
  pageSize: 100,
} as const;

export type VaultTerms = {
  name: string;
  symbol: string;
  fees: FeeConfig;
  maxSlippageBps: number;
};

const VAULT_CREATED = hash.getSelectorFromName("VaultCreated");

/** Lists the problems with a set of terms, using the same rules as the contract. */
export function validateTerms(terms: VaultTerms): string[] {
  const problems: string[] = [];
  const name = terms.name.trim();
  const symbol = terms.symbol.trim();
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  if (bytes(name) < 1 || bytes(name) > FACTORY_LIMITS.maxNameLength) {
    problems.push(`Name must be 1 to ${FACTORY_LIMITS.maxNameLength} characters.`);
  }
  if (bytes(symbol) < 1 || bytes(symbol) > FACTORY_LIMITS.maxSymbolLength) {
    problems.push(`Symbol must be 1 to ${FACTORY_LIMITS.maxSymbolLength} characters.`);
  }
  const fees: [string, number][] = [
    ["Entry fee", terms.fees.entryFeeBps],
    ["Exit fee", terms.fees.exitFeeBps],
    ["Management fee", terms.fees.managementFeeBps],
  ];
  for (const [label, bps] of fees) {
    if (!Number.isInteger(bps) || bps < 0 || bps > FACTORY_LIMITS.maxFeeBps) {
      problems.push(`${label} must be between 0% and ${FACTORY_LIMITS.maxFeeBps / 100}%.`);
    }
  }
  const slippage = terms.maxSlippageBps;
  if (!Number.isInteger(slippage) || slippage < 0 || slippage > FACTORY_LIMITS.maxSlippageBps) {
    problems.push(`Max slippage must be between 0% and ${FACTORY_LIMITS.maxSlippageBps / 100}%.`);
  }
  return problems;
}

/** Read and call-building access to the VaultFactory. */
export class FactoryClient {
  readonly address: string;
  private readonly factory;

  constructor(address: string, provider: ProviderInterface) {
    this.address = toAddress(address);
    this.factory = new Contract({
      abi: VAULT_FACTORY_ABI,
      address: this.address,
      providerOrAccount: provider,
    }).typedv2(VAULT_FACTORY_ABI);
  }

  async vaultCount(): Promise<number> {
    return Number(await this.factory.vault_count());
  }

  /** Every vault the factory created, oldest first. */
  async allVaults(): Promise<string[]> {
    const count = await this.vaultCount();
    const pages: Promise<string[]>[] = [];
    for (let from = 0; from < count; from += FACTORY_LIMITS.pageSize) {
      pages.push(
        this.factory
          .vaults(from, Math.min(FACTORY_LIMITS.pageSize, count - from))
          .then((list) => list.map((vault) => toAddress(vault))),
      );
    }
    return (await Promise.all(pages)).flat();
  }

  async vaultsOf(leader: string): Promise<string[]> {
    return (await this.factory.vaults_of(leader)).map((vault) => toAddress(vault));
  }

  async isVault(vault: string): Promise<boolean> {
    return Boolean(await this.factory.is_vault(vault));
  }

  createVaultCall(terms: VaultTerms): Call {
    return {
      contractAddress: this.address,
      entrypoint: "create_vault",
      calldata: CallData.compile({
        name: byteArray.byteArrayFromString(terms.name.trim()),
        symbol: byteArray.byteArrayFromString(terms.symbol.trim()),
        fee_config: {
          entry_fee_bps: terms.fees.entryFeeBps,
          exit_fee_bps: terms.fees.exitFeeBps,
          management_fee_bps: terms.fees.managementFeeBps,
        },
        max_slippage_bps: terms.maxSlippageBps,
      }),
    };
  }

  /** The vault address from a create_vault receipt's VaultCreated event, if there is one. */
  createdVault(events: { from_address: string; keys: string[] }[]): string | null {
    const event = events.find(
      (item) =>
        toAddress(item.from_address) === this.address &&
        item.keys.length >= 2 &&
        BigInt(item.keys[0]!) === BigInt(VAULT_CREATED),
    );
    return event ? toAddress(event.keys[1]!) : null;
  }
}
