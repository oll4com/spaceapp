/* @vitest-environment node */
import type { GatewayRequestLogFilter } from "@space/contracts";
import { describe, expect, it } from "vitest";
import { gatewayLogFilterParams, gatewayLogsCsvUrl } from "../src/features/space-gateway/gateway-log-query.js";

const exportPath = "/api/admin/gateway/logs/export.csv";

describe("gateway request log query", () => {
  it("leaves an empty filter without parameters or a stray ?", () => {
    expect(gatewayLogFilterParams().toString()).toBe("");
    expect(gatewayLogFilterParams({}).toString()).toBe("");
    expect(gatewayLogFilterParams({ q: "", models: [] }).toString()).toBe("");
    expect(gatewayLogsCsvUrl()).toBe(exportPath);
    expect(gatewayLogsCsvUrl({})).toBe(exportPath);
  });

  it("repeats the key for each value of a list filter", () => {
    expect(gatewayLogFilterParams({ models: ["a", "b"] }).toString()).toBe("model=a&model=b");
  });

  const account = `gw_account:${"a".repeat(32)}`;
  const otherAccount = `gw_account:${"b".repeat(32)}`;
  const apiKey = `gw_key:${"c".repeat(32)}`;
  const otherApiKey = `gw_key:${"d".repeat(32)}`;
  it.each<[string, string, GatewayRequestLogFilter, string[]]>([
    ["accountIds", "account", { accountIds: [account, otherAccount] }, [account, otherAccount]],
    ["apiKeyIds", "key", { apiKeyIds: [apiKey, otherApiKey] }, [apiKey, otherApiKey]],
    ["models", "model", { models: ["gpt-5", "claude-opus"] }, ["gpt-5", "claude-opus"]],
    ["providers", "provider", { providers: ["CODEX", "CLAUDE"] }, ["CODEX", "CLAUDE"]],
    ["statuses", "status", { statuses: ["RATE_LIMITED", "ERROR"] }, ["RATE_LIMITED", "ERROR"]],
    ["clients", "client", { clients: ["opencode", "codex-cli"] }, ["opencode", "codex-cli"]]
  ])("maps %s to the %s key", (_field, key, filter, values) => {
    const params = gatewayLogFilterParams(filter);
    expect([...params.keys()]).toEqual([key, key]);
    expect(params.getAll(key)).toEqual(values);
  });

  it("sets the search text and time range once", () => {
    const params = gatewayLogFilterParams({ q: "timeout", from: "2026-12-01T00:00:00.000Z", to: "2026-12-06T00:00:00.000Z" });
    expect(params.get("q")).toBe("timeout");
    expect(params.get("from")).toBe("2026-12-01T00:00:00.000Z");
    expect(params.get("to")).toBe("2026-12-06T00:00:00.000Z");
  });

  it("encodes spaces and & in the search text", () => {
    const params = gatewayLogFilterParams({ q: "rate limit & retry" });
    expect(params.toString()).toBe("q=rate+limit+%26+retry");
    expect(new URLSearchParams(params.toString()).get("q")).toBe("rate limit & retry");
  });

  it("builds the CSV export address from the same parameters", () => {
    const filter: GatewayRequestLogFilter = { q: "a&b", models: ["gpt", "claude"], statuses: ["ERROR"] };
    expect(gatewayLogsCsvUrl(filter)).toBe(`${exportPath}?q=a%26b&model=gpt&model=claude&status=ERROR`);
    expect(gatewayLogsCsvUrl(filter)).toBe(`${exportPath}?${gatewayLogFilterParams(filter).toString()}`);
  });
});
