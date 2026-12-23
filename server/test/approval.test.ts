import { ec } from "starknet";
import { describe, expect, it } from "vitest";
import { actionsHash, approvalHash, approvalTypedData } from "../src/approval.js";
import { GuardianSigner, jointSignature, soloSignature, GUARDIAN_ALONE } from "../src/signer.js";

describe("SNIP-12 approval", () => {
  it("matches the vector in tests/test_approval.cairo", () => {
    const actions = actionsHash([1n, 2n, 3n]);
    expect(actions).toBe(0x2f0d8840bcf3bc629598d8a6cc80cb7c0d9e52d93dab244bbf9cd0dca0ad082n);
    expect(approvalHash("SN_SEPOLIA", 0x1eaden, 0xa017n, actions, 1_700_000_000n)).toBe(
      0x1d849082faab9395b485bf69bb4f294c1cb8626a1d46182809a2c3788da6143n,
    );
  });

  it("names the vault and expiry so a wallet can show them", () => {
    const data = approvalTypedData("SN_MAIN", 0xa017n, 5n, 99n);
    expect(data.primaryType).toBe("VeilfundApproval");
    expect(data.message).toEqual({ vault: "0xa017", actions: "0x5", expires: "99" });
  });

  it("guardian signature verifies against the guardian's key", () => {
    const signer = new GuardianSigner(0x6a4d1an, 0x6aan, "SN_SEPOLIA");
    const [r, s] = signer.approve(0xa017n, 5n, 99n);
    const message = approvalHash("SN_SEPOLIA", 0x6aan, 0xa017n, 5n, 99n);
    const sig = new ec.starkCurve.Signature(r!, s!);
    const fullKey = ec.starkCurve.getPublicKey("0x6a4d1a");
    expect(ec.starkCurve.verify(sig, "0x" + message.toString(16), fullKey)).toBe(true);
    expect(signer.publicKey).toBe(ec.starkCurve.getStarkKey("0x6a4d1a"));
    expect(JSON.stringify(signer)).not.toContain("6a4d1a");
  });

  it("lays out the pool transaction's signature", () => {
    expect(jointSignature(9n, [1n, 2n], [3n, 4n, 5n])).toEqual([0n, 9n, 2n, 1n, 2n, 3n, 3n, 4n, 5n]);
    expect(soloSignature(GUARDIAN_ALONE, 9n, [1n, 2n])).toEqual([2n, 9n, 2n, 1n, 2n]);
    expect(() => soloSignature(0n, 9n, [])).toThrow();
  });
});
