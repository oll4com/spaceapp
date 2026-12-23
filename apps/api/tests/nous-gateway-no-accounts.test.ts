import { gatewayLogStatusCategory } from "@space/contracts";
import { describe, expect, it } from "vitest";
import { openCodeRouteServes } from "../src/nous/gateway-no-accounts.js";

const NOW = Date.parse("2026-12-22T05:00:00.000Z");
const MODEL = "space-gateway-bedrock/claude-opus-4-6";
type Row = { at: string; status: "success" | "error"; errorCode?: string; accountId?: string; key?: string };
/** The Gateway's log, filtered as listRequestLogs does; rows newest first. */
const admin = (rows: Row[], available = false) => ({
  paneProviderAvailability: async () => ({ "space-gateway-bedrock": { available } }),
  listApiKeys: async () => ({ data: [{ id: "gw_key:oc", name: "opencode-free-pools" }, { id: "gw_key:codex", name: "Codex CLI" }] }),
  listRequestLogs: async ({ filter }: { filter: { apiKeyIds: string[]; from: string; statuses: string[]; providers: string[]; models: string[] } }) => ({
    data: filter.providers[0] === "BEDROCK" && filter.models[0] === "claude-opus-4-6" ? rows.filter((row) => filter.apiKeyIds.includes(row.key ?? "gw_key:oc") && row.at >= filter.from
      && filter.statuses.includes(gatewayLogStatusCategory({ status: row.status, errorCode: row.errorCode ?? null }))).slice(0, 1).map((row) => ({ errorCode: null, accountId: null, ...row })) : [] })
}) as unknown as Parameters<typeof openCodeRouteServes>[0];
const serves = (rows: Row[]) => openCodeRouteServes(admin(rows), MODEL, NOW);
const ok: Row = { at: "2026-12-22T01:49:54.000Z", status: "success", accountId: "gw_account:a" };

describe("openCodeRouteServes (operator 21/12: every OpenCode pane read «no accounts»)", () => {
  it("is open only on a recent answered OpenCode request with no newer pool refusal", async () => {
    expect(await serves([ok])).toBe(true);
    expect(await serves([])).toBe(false);
    expect(await serves([{ ...ok, at: "2026-12-20T01:49:54.000Z" }])).toBe(false);
    expect(await serves([{ ...ok, key: "gw_key:codex" }])).toBe(false);
    expect(await serves([{ at: "2026-12-22T04:00:00.000Z", status: "error", errorCode: "no_accounts" }, ok])).toBe(false);
    expect(await serves([{ at: "2026-12-22T04:00:00.000Z", status: "error", errorCode: "rate_limit_exceeded" }, ok])).toBe(false);
  });

  it("a timed pool refusal closes it only until the limit ends; no_accounts until an answered request", async () => {
    const refused = (errorCode: string): Row => ({ at: "2026-12-22T04:00:00.000Z", status: "error", errorCode });
    const open = (rows: Row[], available: boolean) => openCodeRouteServes(admin(rows, available), MODEL, NOW);
    expect(await open([refused("rate_limit_exceeded"), ok], false)).toBe(false);
    expect(await open([refused("rate_limit_exceeded"), ok], true)).toBe(true);
    expect(await open([refused("rate_limit_exceeded")], true)).toBe(false);
    expect(await open([refused("no_accounts"), ok], true)).toBe(false);
  });

  it("an error of one request that reached an account or the provider does not close it", async () => {
    expect(await serves([{ at: "2026-12-22T04:00:00.000Z", status: "error", errorCode: "http_400" }, ok])).toBe(true);
    expect(await serves([{ at: "2026-12-22T04:00:00.000Z", status: "error", errorCode: "rate_limit_exceeded", accountId: "gw_account:a" }, ok])).toBe(true);
    expect(await serves([{ at: "2026-12-22T04:00:00.000Z", status: "error", errorCode: "http_400" }])).toBe(false);
  });

  it("an unread log or an unknown provider is closed; an install without the Gateway is not judged", async () => {
    expect(await openCodeRouteServes({ listApiKeys: async () => { throw new Error("down"); } } as never, MODEL, NOW)).toBe(false);
    expect(await openCodeRouteServes(admin([ok]), "opencode/big-pickle", NOW)).toBe(false);
    expect(await openCodeRouteServes(undefined, MODEL, NOW)).toBe(true);
  });
});
