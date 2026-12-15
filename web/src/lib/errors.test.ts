import { describe, expect, it } from "vitest";

import { describeError } from "@/lib/errors";

describe("describeError", () => {
  it("extracts the vault's revert reason", () => {
    const error = new Error("Execution failed. Failure reason: 0x... ('Vault: slippage exceeded').");
    expect(describeError(error)).toBe("Vault: slippage exceeded");
  });
  it("explains a rejected wallet prompt", () => {
    expect(describeError(new Error("User rejected request"))).toBe(
      "You declined the request in your wallet.",
    );
  });
});
