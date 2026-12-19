import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { GATEWAY_FREE_GRANTS, SPACE_AGENT_HOME, type GatewaySharedCredit } from "@space/contracts";
import type { GatewayRepository } from "@space/db";
import { readAzureCredit, type AzureCreditReading } from "./azure-credit-reading.js";

const dirDefault = join(SPACE_AGENT_HOME, "agent-workspace/billing/azure-account-credits");
const bindings = z.discriminatedUnion("source", [
  z.object({ source: z.literal("msfs-daily") }).strict(),
  z.object({ source: z.literal("azure-billing"), leftUsd: z.number().finite().nonnegative(), grantedUsd: z.number().finite().positive(), readAt: z.string().datetime({ offset: true }),
    expiresOn: z.iso.date().optional(), subscriptionId: z.string().uuid(), billingProfileId: z.string().min(1), resourceId: z.string().min(1) }).strict()
]);
const stale = (readAt: string, now: number) => !(Date.parse(readAt) <= now && now - Date.parse(readAt) <= 36 * 3_600_000);
async function bindingOf(id: string, dir: string) {
  if (!/^gw_account:[a-f0-9]{32}$/.test(id)) return null;
  try { return bindings.parse(JSON.parse(await readFile(join(dir, `${id.slice(11)}.json`), "utf8"))); } catch { return null; }
}
export const dailyAzureBalance = (r: AzureCreditReading, granted: number, now: number): GatewaySharedCredit => ({ left: r.leftUsd, granted, currency: "USD", readAt: r.readAt,
  scope: "Azure sponsorship credit shared by every Azure service on the billing profile, not Azure OpenAI alone", source: "Azure Billing balance summary (MSfS daily Azure check)", stale: stale(r.readAt, now) });

export async function readAzureAccountCredits(ids: string[], daily: GatewaySharedCredit | undefined, now: number, dir = dirDefault) {
  const credits = new Map<string, GatewaySharedCredit>();
  await Promise.all(ids.map(async id => {
    const b = await bindingOf(id, dir);
    if (b?.source === "msfs-daily" && daily) credits.set(id, daily);
    if (b?.source === "azure-billing" && Date.parse(b.readAt) <= now) credits.set(id, { left: b.leftUsd, granted: b.grantedUsd, currency: "USD", readAt: b.readAt,
      stale: stale(b.readAt, now), scope: "Azure subscription billing profile", source: "Azure Billing balance summary" });
  }));
  return credits;
}

export type AzureRoom = { fraction: number; resource: string | null; leftUsd?: number };
// The exact-model pilot never borrows the legacy pool estimate. Unverified profiles, or a missed/held MSfS check, get no paid traffic.
export async function azureCreditRoom(ids: string[], repository: Pick<GatewayRepository, "accountDailyUsage">, now: number, dir = dirDefault, daily = readAzureCredit) {
  const result = new Map<string, AzureRoom>();
  const [records, reading] = await Promise.all([Promise.all(ids.map(id => bindingOf(id, dir))), daily().catch(() => null)]);
  const profiles = records.map(b => b?.source === "msfs-daily" ? b.source : b?.billingProfileId.toLowerCase());
  const candidates = records.flatMap((b, i) => {
    if (!b || profiles.indexOf(profiles[i]) !== profiles.lastIndexOf(profiles[i])) return [];
    let left: number, grant: number, readAt: string, expires: string | undefined, resource: string | null = null;
    if (b.source === "msfs-daily") {
      if (!reading || reading.m3Crossed !== false) return [];
      ({ leftUsd: left, readAt, expires } = reading); grant = GATEWAY_FREE_GRANTS.AZURE_OPENAI!.sharedUsd!;
    } else {
      const match = /^\/subscriptions\/([^/]+)\/resourceGroups\/[^/]+\/providers\/Microsoft\.CognitiveServices\/accounts\/([a-z0-9-]+)$/i.exec(b.resourceId);
      if (!match || match[1]!.toLowerCase() !== b.subscriptionId.toLowerCase() || !/^\/providers\/Microsoft\.Billing\/billingAccounts\/[\w.:-]+\/billingProfiles\/[\w-]+$/i.test(b.billingProfileId)) return [];
      ({ leftUsd: left, grantedUsd: grant, readAt, expiresOn: expires } = b); resource = match[2]!.toLowerCase();
    }
    if (!expires || !(Date.parse(expires) > now) || stale(readAt, now) || !(left >= 0 && left <= grant)) return [];
    return [{ id: ids[i]!, resource, left, grant, day: new Date(readAt).toISOString().slice(0, 10) }];
  });
  if (!candidates.length) return result;
  // Billing can lag: conservatively subtract the entire reading day's Gateway spend on that account, never another account's spend.
  const usage = await repository.accountDailyUsage(candidates.map(c => c.day).sort()[0]!, new Date(now).toISOString().slice(0, 10));
  for (const c of candidates) {
    const spent = usage.filter(r => r.accountId === c.id && r.day >= c.day).reduce((sum, r) => sum + r.costUsd, 0);
    const fraction = (c.left - spent) / c.grant;
    if (spent >= 0 && fraction > 0.10) result.set(c.id, { fraction, resource: c.resource, leftUsd: c.left - spent });
  }
  return result;
}
