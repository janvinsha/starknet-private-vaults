import { describe, expect, it } from "vitest";

import { hashActions } from "../../../server/src/actions";
import {
  registerActionsHash,
  registerPoolCall,
  serializeRegisterActions,
} from "./guardian";
import { toAddress } from "./felt";

describe("demo guardian helpers", () => {
  it("hashes the pool registration actions in the same format as the guardian", () => {
    const vault = 0x123n;
    const random = 0x456n;
    const salt = 0x789n;
    const actions = [
      { kind: "SetViewingKey" as const, random },
      { kind: "OpenChannel" as const, recipient: vault, index: 0, random, salt },
    ];

    expect(registerActionsHash(vault, random, salt)).toBe(hashActions(actions));
  });

  it("builds the demo pool execute call with the approved action hash inputs", () => {
    const call = registerPoolCall(0x10n, 0x20n, 0x30n, 0x40n, 0x50n, [0x60n, 0x70n]);

    expect(call.entrypoint).toBe("execute_client");
    expect(call.calldata).toEqual([
      toAddress(0x20n),
      "0x30",
      ...serializeRegisterActions(0x20n, 0x40n, 0x50n).map((value) => "0x" + value.toString(16)),
      "0x2",
      "0x60",
      "0x70",
    ]);
  });
});
