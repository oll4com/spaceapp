import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readAzureAccountCredits } from "../src/gateway/azure-account-credits.js";
import { gatewayPoolProviderAccounts } from "../src/api-provider-balance-services.js";
import { apiProviderAccountSchema } from "@space/contracts";

it("binds each reading by account ID across renames and reordering; missing or broken bindings never inherit the daily grant", async () => {
  const dir = await mkdtemp(join(tmpdir(), "space-azure-credits-"));
  const [a, b, c, d] = ["a", "b", "c", "d"].map(k => `gw_account:${k.repeat(32)}`) as [string, string, string, string];
  const readAt = "2026-12-10T12:00:00Z";
  const daily = { left: 1000, granted: 5000, currency: "USD", readAt, source: "Azure Billing", scope: "Profile", stale: true };
  try {
    await Promise.all([[a, { source: "msfs-daily" }], [b, { source: "azure-billing", grantedUsd: 5000, leftUsd: 0, readAt, subscriptionId: "00000000-0000-4000-8000-000000000001", resourceId: "/resource", billingProfileId: "/profile" }], [c, {}]].map(([id, data]) => writeFile(join(dir, `${String(id).split(":")[1]}.json`), JSON.stringify(data))));
    const ids = [b, d, a, c];
    const credits = await readAzureAccountCredits(ids, daily, Date.parse("2026-12-12T12:00:00Z"), dir);
    const [row] = gatewayPoolProviderAccounts(ids.map(id => ({ id, provider: "AZURE_OPENAI", status: "ACTIVE", label: `Resource ${id}` })), readAt, null, credits);
    const members = apiProviderAccountSchema.parse(row).pooledAccounts!;
    expect(members.map(m => m.credit?.left)).toEqual([0, undefined, 1000, undefined]);
    expect(members[0]?.credit?.stale).toBe(true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
