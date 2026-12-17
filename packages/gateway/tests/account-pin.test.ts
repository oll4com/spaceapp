import { describe, expect, it } from "vitest";
import { accountScope } from "../src/providers/account-pin.js";

const pin = `gw_account:${"a".repeat(32)}`;
const other = `gw_account:${"b".repeat(32)}`;
const request = (value?: string) => ({ headers: value === undefined ? {} : { "x-space-gateway-account": value } });

describe("x-space-gateway-account pin (Codex provider menu, operator 17/12)", () => {
  it("narrows the pool to the pinned account, never widening a scoped key", () => {
    expect(accountScope({ accountScopeEnabled: false, accountIds: [] }, request())).toBeNull();
    expect([...accountScope({ accountScopeEnabled: false, accountIds: [] }, request(pin))!]).toEqual([pin]);
    expect([...accountScope({ accountScopeEnabled: true, accountIds: [pin, other] }, request(pin))!]).toEqual([pin]);
    expect([...accountScope({ accountScopeEnabled: true, accountIds: [other] }, request(pin))!]).toEqual([]);
  });

  it("ignores a value that is not a Gateway account id (Claude's e-mail pin is its own)", () => {
    expect([...accountScope({ accountScopeEnabled: true, accountIds: [other] }, request("someone@example.invalid"))!]).toEqual([other]);
    expect(accountScope({ accountScopeEnabled: false, accountIds: [] }, request("gw_account:xyz"))).toBeNull();
  });
});
