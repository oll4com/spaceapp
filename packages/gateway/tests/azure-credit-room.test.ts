import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { azureCreditRoom } from "../src/azure-account-credits.js";

it("keeps the 10% reserve and M3 guard per verified profile; stale, expired, copied or mismatched bindings cannot fund auto", async () => {
  const dir = await mkdtemp(join(tmpdir(), "space-credit-pilot-"));
  const ids = ["a", "b", "c"].map(s => `gw_account:${s.repeat(32)}`);
  const readAt = "2026-12-15T23:00:00Z", expires = "2027-08-01", now = Date.parse("2026-12-16T01:00:00Z");
  const sub = "00000000-0000-4000-8000-000000000001";
  const b = { source: "azure-billing", leftUsd: 5000, grantedUsd: 5000, readAt, expiresOn: expires, subscriptionId: sub,
    billingProfileId: "/providers/Microsoft.Billing/billingAccounts/test/billingProfiles/test", resourceId: `/subscriptions/${sub}/resourceGroups/test/providers/Microsoft.CognitiveServices/accounts/resource-b` };
  const put = (i: number, obj: unknown) => writeFile(join(dir, ids[i]!.slice(11) + ".json"), JSON.stringify(obj));
  let m3Crossed = false, spentB = 5;
  const repository = { accountDailyUsage: async () => [4500, spentB].map((costUsd,i) => ({day: "2026-12-16", accountId: ids[i]!, model: "test", tokens: 1, costUsd})) };
  const load = () => azureCreditRoom(ids, repository, now, dir, async () => ({ leftUsd: 5000, day: "2026-12-15", expires, readAt, m3Crossed }));
  try {
    await put(0, {source:"msfs-daily"}); await put(1, b);
    expect([...(await load())]).toEqual([[ids[1], {fraction: .999, resource:"resource-b", leftUsd: 4995}]]);
    spentB = 4500; expect((await load()).size).toBe(0);
    spentB = 0; m3Crossed = true;
    await put(2, b); expect((await load()).size).toBe(0); await put(2, {});
    for (const patch of [{readAt:"2026-12-13T00:00:00Z"}, {readAt:"2027-01-01T00:00:00Z"}, {expiresOn:undefined}, {expiresOn:"2026-12-16"}, {resourceId:"/wrong"}]) {
      await put(1, {...b,...patch}); expect((await load()).size).toBe(0);
    }
    const good = { accountDailyUsage: async () => [] };
    expect((await azureCreditRoom(ids, good, now, dir, async () => ({day:"2026-12-15", readAt, expires, leftUsd:2000, m3Crossed:true}))).size).toBe(0);
    expect((await azureCreditRoom(ids, good, now, dir, async () => ({day:"2026-12-15", readAt, expires, leftUsd:2000, m3Crossed:false}))).get(ids[0]!)).toEqual({ fraction:.4, resource:null, leftUsd: 2000 });
  } finally { await rm(dir, {recursive:true,force:true}); }
});
