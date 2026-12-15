import { ec } from "starknet";

/**
 * The guardian's half of the vault account's joint signature. The leader signs the same
 * transaction hash; the account accepts `[0, r_leader, s_leader, r_guardian, s_guardian]`.
 */
export class GuardianSigner {
  readonly publicKey: string;

  constructor(private readonly privateKey: bigint) {
    this.publicKey = ec.starkCurve.getStarkKey("0x" + privateKey.toString(16));
  }

  sign(transactionHash: bigint): [string, string] {
    const sig = ec.starkCurve.sign("0x" + transactionHash.toString(16), "0x" + this.privateKey.toString(16));
    return ["0x" + sig.r.toString(16), "0x" + sig.s.toString(16)];
  }

  static joint(leader: [string, string], guardian: [string, string]): string[] {
    return ["0x0", ...leader, ...guardian];
  }

  toJSON() {
    return { publicKey: this.publicKey };
  }
}
