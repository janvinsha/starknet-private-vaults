import { hash, typedData, type TypedData } from "starknet";

/**
 * The SNIP-12 (revision 1) message the leader and the guardian sign to let a vault act in the
 * STRK20 pool. It must match `src/approval.cairo` exactly; `test/approval.test.ts` and
 * `tests/test_approval.cairo` check the same vector on both sides.
 */
export const APPROVAL_TYPES = {
  StarknetDomain: [
    { name: "name", type: "shortstring" },
    { name: "version", type: "shortstring" },
    { name: "chainId", type: "shortstring" },
    { name: "revision", type: "shortstring" },
  ],
  VeilfundApproval: [
    { name: "vault", type: "ContractAddress" },
    { name: "actions", type: "felt" },
    { name: "expires", type: "u128" },
  ],
};

/** Hash of the pool actions as they appear in the call, after the user address and the key. */
export const actionsHash = (actionsCalldata: bigint[]) =>
  BigInt(hash.computePoseidonHashOnElements(actionsCalldata));

export function approvalTypedData(
  chainId: string,
  vault: bigint,
  actions: bigint,
  expires: bigint,
): TypedData {
  return {
    types: APPROVAL_TYPES,
    primaryType: "VeilfundApproval",
    domain: { name: "Veilfund", version: "1", chainId, revision: "1" },
    message: {
      vault: "0x" + vault.toString(16),
      actions: "0x" + actions.toString(16),
      expires: expires.toString(),
    },
  };
}

/** The hash `signer`'s account checks in `is_valid_signature`. */
export const approvalHash = (
  chainId: string,
  signer: bigint,
  vault: bigint,
  actions: bigint,
  expires: bigint,
) => BigInt(typedData.getMessageHash(approvalTypedData(chainId, vault, actions, expires), signer));
