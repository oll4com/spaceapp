import type { AntigravityUsageAccount, AntigravityUsageAccountList, CliAccountIdentity } from "@space/contracts";
import type { SharedQuotaCache } from "../desktop-widgets/shared-quota-cache.js";

const emailKey = (account: { email?: string | null }) => account.email?.trim().toLowerCase();

// The CLI can confirm a profile's email even when the API cannot read its private quota file.
export function withAntigravityProfileQuotas(quota: SharedQuotaCache | null, identities: CliAccountIdentity[] | null): SharedQuotaCache | null {
  const list = quota?.agy;
  if (!quota || !list?.gatewayAccounts?.length || !identities) return quota;
  const data = [...list.data];
  const outOfRotation = [...(list.outOfRotation ?? [])];
  const sampled = new Set([...data, ...outOfRotation].map((account) => account.id));
  for (const identity of identities) {
    const email = emailKey(identity);
    if (identity.runtimeId !== "cli:gemini" || identity.authStatus !== "CONNECTED" || sampled.has(identity.profileId)) continue;
    // An adopted profile can report just "signed in"; a known current email takes precedence if the profile changed hands.
    const matches = list.gatewayAccounts.filter((account) => email ? emailKey(account) === email : account.profileId === identity.profileId);
    const member = matches.find((account) => !account.gatewayStatus) ?? matches[0];
    if (member) (member.gatewayStatus ? outOfRotation : data).push({ ...member, id: identity.profileId, label: identity.displayName });
  }
  return { ...quota, agy: { ...list, data, outOfRotation } };
}

// A subscription can be both a local profile and a Gateway member. Count its weekly quota only once.
export function antigravityMenuAccounts(list: AntigravityUsageAccountList): AntigravityUsageAccount[] {
  const accounts = new Map<string, AntigravityUsageAccount>();
  for (const account of [...list.data, ...(list.gatewayAccounts ?? [])]) {
    if (account.gatewayStatus || account.status !== "CONNECTED") continue;
    const key = emailKey(account) || account.id;
    if (!accounts.has(key)) accounts.set(key, account);
  }
  return [...accounts.values()];
}
