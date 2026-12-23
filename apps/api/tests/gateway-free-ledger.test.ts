import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiProviderAccountListSchema, gatewayFreeLedgerLine } from "@space/contracts";
import { describe, expect, it } from "vitest";
import { gatewayPoolProviderAccounts } from "../src/api-provider-balance-services.js";
import { readAzureCredit } from "@space/gateway";
import { buildFreeLedger, loadFreeLedger } from "../src/gateway/free-ledger.js";
import { nousProviderRooms, renderNousProviderAdvice } from "../src/nous/tokens.js";

// Operator 7/11 (nous_msg:d9b67550): a record of the free tokens granted and of those spent, so we know what is left, per pool, everywhere the same.
const now = Date.parse("2026-11-07T12:00:00.000Z");
const usage = [
  { provider: "INCEPTION" as const, day: "2026-11-05", requests: 9, inputTokens: 9_000, outputTokens: 1_000, reasoningTokens: 0, costUsd: 0 },
  { provider: "INCEPTION" as const, day: "2026-11-07", requests: 3, inputTokens: 1_000_000, outputTokens: 234_000, reasoningTokens: 0, costUsd: 0 },
  { provider: "ADAPTION" as const, day: "2026-11-07", requests: 4, inputTokens: 21_805, outputTokens: 160, reasoningTokens: 0, costUsd: 0 },
  { provider: "AMD_TOKEN_LAB" as const, day: "2026-11-07", requests: 3, inputTokens: 22_460, outputTokens: 12, reasoningTokens: 0, costUsd: 0.0062 },
  { provider: "AZURE_OPENAI" as const, day: "2026-11-07", requests: 364, inputTokens: 1_600_000, outputTokens: 46_933, reasoningTokens: 0, costUsd: 0 },
  { provider: "GROQ" as const, day: "2026-10-01", requests: 50, inputTokens: 50_000, outputTokens: 5_000, reasoningTokens: 0, costUsd: 0 },
  { provider: "GROQ" as const, day: "2026-11-06", requests: 5, inputTokens: 7_680, outputTokens: 152, reasoningTokens: 0, costUsd: 0 }
];
const accounts = [{ provider: "INCEPTION" as const, status: "ACTIVE" }, { provider: "ADAPTION" as const, status: "ACTIVE" }, { provider: "GROQ" as const, status: "RATE_LIMITED" },
  { provider: "AMD_TOKEN_LAB" as const, status: "ACTIVE" }, { provider: "OVH" as const, status: "DEACTIVATED" }, { provider: "CLAUDE" as const, status: "ACTIVE" }];
const poolModels = { fetchedAt: "2026-11-07T11:00:00.000Z", data: [{ provider: "INCEPTION" as const, models: ["mercury-3", "mercury-2.5"], error: null },
  { provider: "ZAI" as const, models: ["glm-4.5-flash", "glm-5"], error: null }] };

describe("free-token ledger", () => {
  it("counts each grant from its start and each free tier over 30 days, and says what is left only when it is known", () => {
    const ledger = buildFreeLedger({ accounts, usage, poolModels, now });
    const row = (provider: string) => ledger.rows.find((entry) => entry.provider === provider)!;
    // Inception: 100M granted on 6/11; the 5/11 test before the grant does not count.
    expect(row("INCEPTION")).toMatchObject({ kind: "GRANT", granted: { amount: 100_000_000, unit: "tokens" }, spent: { requests: 3, tokens: 1_234_000 },
      left: 98_766_000, leftPercent: 98.8, lastUsedAt: "2026-11-07", accounts: 1, models: ["mercury-3", "mercury-2.5"] });
    expect(gatewayFreeLedgerLine(row("INCEPTION"))).toBe("100M tokens granted · 1.23M tokens used · 98.77M tokens left (99%) · last used 2026-11-07");
    // A dollar grant whose provider reports no cost: its tokens, and no "left" made up.
    expect(row("ADAPTION")).toMatchObject({ granted: { amount: 2481.88, unit: "usd" }, spent: { tokens: 21_965, costUsd: 0 }, left: null });
    expect(gatewayFreeLedgerLine(row("ADAPTION"))).toContain("$2482 granted · 22k tokens used · left: the provider reports no cost");
    // A grant not yet joined is still listed (0 accounts); a free tier counts its last 30 days; a deactivated pool without a grant is not ours.
    expect(row("JINA")).toMatchObject({ accounts: 0, spent: { requests: 0 }, left: 10_000_000 });
    expect(row("GROQ")).toMatchObject({ kind: "FREE_TIER", granted: null, spent: { requests: 5 }, left: null });
    expect(ledger.rows.some((entry) => entry.provider === "OVH" || entry.provider === "CLAUDE")).toBe(false);
    // Azure reports no cost: its gpt-5-mini list price makes "left" an estimate, and the line says so.
    expect(row("AZURE_OPENAI")).toMatchObject({ spent: { costUsd: 0.493866, estimated: true }, left: 2999.51 });
    expect(gatewayFreeLedgerLine(row("AZURE_OPENAI"))).toContain("$3000 Space Gateway stop without a billing reading, on the shared $5000 credit · 1.65M tokens (about $0.49) used · about $3000 left (100%) (estimate)");
  });

  it("puts the same line on the Quotas pool rows and in Nous's provider advice", () => {
    const ledger = buildFreeLedger({ accounts, usage, poolModels, now });
    const rows = gatewayPoolProviderAccounts(accounts, "2026-11-07T12:00:00.000Z", ledger);
    const inception = rows.find((entry) => entry.id === "gateway-inception")!;
    expect(inception).toMatchObject({ label: "Inception Labs", status: "CONNECTED", remainingPercent: 98.8, models: ["mercury-3", "mercury-2.5"] });
    expect(inception.detail).toBe(gatewayFreeLedgerLine(ledger.rows.find((entry) => entry.provider === "INCEPTION")!));
    expect(rows.find((entry) => entry.id === "gateway-adaption")).toMatchObject({ balance: null, limit: "$2481.88" });
    const advice = renderNousProviderAdvice(nousProviderRooms([], rows, now), (value) => value, "UTC");
    expect(advice).toContain("Inception Labs");
    expect(advice).toContain("100M tokens granted");
  });

  // nous_msg:d6183c9a: the real Azure Billing balance beside the API-only estimate, with currency, time and its shared scope.
  it("shows Azure's real shared sponsorship credit beside the estimate: fresh, stale, or left out when missing", async () => {
    const reading = { day: "2026-11-07", readAt: "2026-11-07T02:21:21+00:00", leftUsd: 3548.9, expires: "2027-08-04" };
    const fresh = buildFreeLedger({ accounts: [...accounts, { provider: "AZURE_OPENAI", status: "ACTIVE" }], usage, poolModels, now, azureCredit: reading });
    const azure = fresh.rows.find((entry) => entry.provider === "AZURE_OPENAI")!;
    expect(azure).toMatchObject({ left: 2999.51, sharedCredit: { left: 3548.9, granted: 5000, currency: "USD", readAt: reading.readAt, stale: false } });
    expect(azure.sharedCredit!.scope).toContain("not Azure OpenAI alone");
    // Operator 10/12: the real balance leads the line; the Gateway's own record follows, named an estimate.
    expect(gatewayFreeLedgerLine(azure)).toMatch(/^Shared sponsorship credit: \$3,548\.90 USD left of \$5,000\.00 \(71%\), read 2026-11-07 02:21 UTC \(Azure sponsorship credit shared.* · Space Gateway API use \(estimate\): \$3000 Space Gateway stop without a billing reading, on the shared \$5000 credit · .*about \$3000 left/);
    expect(fresh.rows.filter((entry) => entry.sharedCredit).map((entry) => entry.provider)).toEqual(["AZURE_OPENAI"]);
    // The provider balance API (nous_msg:e5dcac0f): the real reading of the whole $5,000 credit is the card; the pool's own $200 stop stays in the detail.
    const apiRow = gatewayPoolProviderAccounts([{ provider: "AZURE_OPENAI", status: "ACTIVE" }], "2026-11-07T12:00:00.000Z", fresh)[0]!;
    expect(apiRow).toMatchObject({ balance: "$3,548.90", usage: "$1,451.10", currency: "USD", limit: "$5,000.00", remainingPercent: 71,
      sharedBalance: { left: 3548.9, granted: 5000, currency: "USD", stale: false } });
    expect(apiRow.detail).toContain("Space Gateway API use (estimate): $3000 Space Gateway stop without a billing reading, on the shared $5000 credit");
    expect(apiProviderAccountListSchema.parse({ data: [apiRow], pagination: { page: 1, pageSize: 1, totalItems: 1, totalPages: 1 }, source: "test", isStale: false, error: null,
      checkedAt: "2026-11-07T12:00:00.000Z" }).data[0]!.sharedBalance).toEqual(apiRow.sharedBalance);

    const stale = buildFreeLedger({ accounts, usage, poolModels, now: now + 2 * 86_400_000, azureCredit: reading }).rows.find((entry) => entry.provider === "AZURE_OPENAI")!;
    expect(stale.sharedCredit!.stale).toBe(true);
    expect(gatewayFreeLedgerLine(stale)).toContain("(stale: the daily read is overdue)");

    const missing = buildFreeLedger({ accounts, usage, poolModels, now, azureCredit: null }).rows.find((entry) => entry.provider === "AZURE_OPENAI")!;
    expect(missing.sharedCredit).toBeUndefined();
    expect(gatewayFreeLedgerLine(missing)).not.toContain("Shared sponsorship");
    // Without a reading the card falls back to the pool's estimate, labelled as one.
    expect(gatewayPoolProviderAccounts([{ provider: "AZURE_OPENAI", status: "ACTIVE" }], "2026-11-07T12:00:00.000Z", { rows: [missing], at: "" })[0]!.balance).toBe("$2999.51 (estimate)");
    // No daily check written, or an unreadable one: the ledger still loads, without the shared line.
    const repository = { listAccounts: async () => [], providerDailyUsage: async () => [] };
    const pools = async () => poolModels;
    expect(await readAzureCredit(join(tmpdir(), "azure-credit-none"))).toBeNull();
    const broken = await loadFreeLedger(repository as never, pools, now, async () => { throw new Error("Azure daily check has no credit left in USD."); });
    expect(broken.rows.find((entry) => entry.provider === "AZURE_OPENAI")!.sharedCredit).toBeUndefined();
  });

  // 11/12 (Bruno: 5 OpenCode panes idle): Z.AI at $270.58 of $300 is past the Gateway's 90% stop, so the advice says avoid, never "use now Z.ai GLM".
  it("marks a dollar grant at the Gateway's 90% stop exhausted, so the advice says avoid it", () => {
    const zai = (costUsd: number) => buildFreeLedger({ accounts: [{ provider: "ZAI", status: "ACTIVE" }], now: Date.parse("2026-12-11T12:00:00.000Z"), poolModels: null,
      usage: [{ provider: "ZAI", day: "2026-12-10", requests: 900, inputTokens: 9_000_000, outputTokens: 900_000, reasoningTokens: 0, costUsd }] });
    const [stopped] = gatewayPoolProviderAccounts([{ provider: "ZAI", status: "ACTIVE" }], "2026-12-11T12:00:00.000Z", zai(270.58));
    expect(stopped).toMatchObject({ id: "gateway-zai", status: "EXHAUSTED" });
    expect(stopped!.detail).toContain("at Space Gateway's 90% stop");
    const advice = renderNousProviderAdvice(nousProviderRooms([], [stopped!], now), (value) => value, "UTC");
    expect(advice).not.toContain("use now Z.ai GLM");
    expect(advice).toMatch(/avoid .*\(no balance left\)/);
    expect(gatewayPoolProviderAccounts([{ provider: "ZAI", status: "ACTIVE" }], "2026-12-11T12:00:00.000Z", zai(200))[0]).toMatchObject({ status: "CONNECTED" });
  });

  // nous_msg:e5dcac0f: AMD Token Lab's 403 access_expired (6/12) is the access period, not a key to replace.
  it("says an AMD Token Lab pool whose access period ended waits for points, never that its key needs replacing", () => {
    const ledger = buildFreeLedger({ accounts: [{ provider: "AMD_TOKEN_LAB", status: "QUOTA_EXCEEDED" }], usage: [], poolModels: null, now });
    const [amd] = gatewayPoolProviderAccounts([{ provider: "AMD_TOKEN_LAB", status: "QUOTA_EXCEEDED", statusReason: "Token Lab access period has ended" }], "2026-12-10T12:00:00.000Z", ledger);
    expect(amd!.status).toBe("EXHAUSTED");
    expect(amd!.detail).toContain("Access period ended (6/12), waiting for AMD Token Lab to add points");
    expect(amd!.detail).not.toMatch(/key needs replacing|re-login/);
  });
});
