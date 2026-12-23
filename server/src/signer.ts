import { ec } from "starknet";
import { approvalHash } from "./approval.js";

/** Signature kinds the vault accepts, as in `private_vault.cairo`. */
export const JOINT = 0n;
export const LEADER_ALONE = 1n;
export const GUARDIAN_ALONE = 2n;

/**
 * The guardian's key. It signs the SNIP-12 approval the vault checks through the guardian
 * account's `is_valid_signature`, so it must be the key of an account whose signature is a plain
 * `[r, s]` (an OpenZeppelin account).
 */
export class GuardianSigner {
  readonly publicKey: string;

  constructor(
    private readonly privateKey: bigint,
    readonly address: bigint,
    readonly chainId: string,
  ) {
    if (privateKey === 0n || address === 0n) throw new Error("guardian key and address required");
    this.publicKey = ec.starkCurve.getStarkKey(hex(privateKey));
  }

  /** Approves `actions` (an actions hash) on `vault` until `expires`. */
  approve(vault: bigint, actions: bigint, expires: bigint): bigint[] {
    const message = approvalHash(this.chainId, this.address, vault, actions, expires);
    const sig = ec.starkCurve.sign(hex(message), hex(this.privateKey));
    return [sig.r, sig.s];
  }

  toJSON() {
    return { publicKey: this.publicKey, address: hex(this.address) };
  }
}

/** `[0, expires, len, ...leader, len, ...guardian]`: the pool transaction's signature. */
export const jointSignature = (expires: bigint, leader: bigint[], guardian: bigint[]) => [
  JOINT,
  expires,
  BigInt(leader.length),
  ...leader,
  BigInt(guardian.length),
  ...guardian,
];

/** `[kind, expires, len, ...sig]` for one signer alone. */
export const soloSignature = (kind: bigint, expires: bigint, sig: bigint[]) => {
  if (kind !== LEADER_ALONE && kind !== GUARDIAN_ALONE) throw new Error("bad signature kind");
  return [kind, expires, BigInt(sig.length), ...sig];
};

function hex(v: bigint) {
  return "0x" + v.toString(16);
}
