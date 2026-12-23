import { describe, expect, it } from "vitest";
import { GATEWAY_FREE_PLAN_PAUSE_REASON } from "@space/contracts";
import { InMemoryGatewayRepository } from "@space/db";
import { AccountPool, type CredentialRefresher } from "../src/accounts/account-pool.js";
import { antigravityAccountActions } from "../src/admin/antigravity-sign-in.js";
import { createCredentialCipher } from "../src/credential-cipher.js";
import { createAntigravityRefresher } from "../src/providers/antigravity/credentials.js";
import { refreshAntigravityAccountUsage, startAntigravityUsagePoller } from "../src/providers/antigravity/usage-refresh.js";
import { createClaudeRefresher } from "../src/providers/claude/credentials.js";

// 31/10: three Google AI Pro accounts lapsed to free and still read "google-ai-pro" (the plan was read only at sign-in).
const cipher = createCredentialCipher(Buffer.alloc(32, 5));
const nowMs = Date.parse("2030-01-10T00:00:00Z");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function pool(provider: "ANTIGRAVITY" | "CLAUDE", planType: string, refresher: CredentialRefresher) {
  const repository = new InMemoryGatewayRepository();
  const accountId = `gw_account:${"7".repeat(32)}`;
  const stored = { accessToken: "at-1", refreshToken: "rt-1", idToken: null, upstreamAccountId: "project-1", accessExpiresAtMs: nowMs - 1 };
  await repository.upsertAccount({ accountId, provider, label: "A", email: null, externalAccountId: "ext-1", planType,
    credentialsEncrypted: cipher.encrypt(JSON.stringify(stored), accountId), credentialsExpiresAt: null, source: "OAUTH", sourceRef: null, lastRefreshAt: null });
  const accounts = new AccountPool({ provider, repository, cipher: () => cipher, refresher, now: () => nowMs });
  return { repository, accounts, account: async () => (await repository.listAccounts()).find((item) => item.id === accountId)! };
}

describe("plan re-read on token refresh", () => {
  const google = (tier: () => Response) => (async (url: string) => (String(url).includes("loadCodeAssist") ? tier() : json({ access_token: "at-2", expires_in: 3600 }))) as unknown as typeof fetch;

  it("keeps serving an Antigravity account whose Google AI Pro lapsed to free, and keeps the plan when the tier read fails", async () => {
    const lapsed = await pool("ANTIGRAVITY", "google-ai-pro", createAntigravityRefresher({ now: () => nowMs, fetchImpl: google(() => json({ currentTier: { id: "free-tier" } })) }));
    expect(await lapsed.accounts.credentials(await lapsed.account())).toMatchObject({ accessToken: "at-2" });
    expect(await lapsed.account()).toMatchObject({ planType: "free", status: "ACTIVE", statusReason: null });

    const transient = await pool("ANTIGRAVITY", "google-ai-pro", createAntigravityRefresher({ now: () => nowMs, fetchImpl: google(() => json({}, 503)) }));
    expect(await transient.accounts.credentials(await transient.account())).toMatchObject({ accessToken: "at-2" });
    expect(await transient.account()).toMatchObject({ planType: "google-ai-pro", status: "ACTIVE" });

    const stillPro = await pool("ANTIGRAVITY", "google-ai-pro", createAntigravityRefresher({ now: () => nowMs,
      fetchImpl: google(() => json({ paidTier: { id: "g1-pro-tier", name: "Google AI Pro" }, currentTier: { id: "standard-tier" } })) }));
    await stillPro.accounts.credentials(await stillPro.account());
    expect(await stillPro.account()).toMatchObject({ planType: "google-ai-pro", status: "ACTIVE" });
  });

  it("resumes an Antigravity account the free-plan rule paused before, and leaves an administrator's pause alone (operator rule 2026-11-17)", async () => {
    const free = await pool("ANTIGRAVITY", "free", createAntigravityRefresher({ now: () => nowMs, fetchImpl: google(() => json({ currentTier: { id: "free-tier" } })) }));
    const { id } = await free.account();
    await free.repository.setAccountStatus(id, "PAUSED", GATEWAY_FREE_PLAN_PAUSE_REASON);
    free.accounts.invalidate();
    expect((await free.accounts.accounts())[0]).toMatchObject({ planType: "free", status: "ACTIVE", statusReason: null });
    expect(await free.account()).toMatchObject({ planType: "free", status: "ACTIVE", statusReason: null });
    expect(await free.accounts.credentials(await free.account())).toMatchObject({ accessToken: "at-2" });

    await free.repository.setAccountStatus(id, "PAUSED", "Paused by an administrator.");
    free.accounts.invalidate();
    expect((await free.accounts.accounts())[0]).toMatchObject({ status: "PAUSED", statusReason: "Paused by an administrator." });
  });

  it("automatically unpauses a free-paused Antigravity account when it upgrades or renews Google AI Pro (nth/mes, 2026-11-08)", async () => {
    const fetchImpl = (async (url: string) => {
      if (String(url).includes("loadCodeAssist")) {
        return json({ cloudaicompanionProject: "project-1", paidTier: { id: "g1-pro-tier", name: "Google AI Pro" }, currentTier: { id: "standard-tier" } });
      }
      if (String(url).includes("retrieveUserQuotaSummary")) {
        return json({ groups: [{ displayName: "Gemini Models", buckets: [{ bucketId: "gemini-5h", window: "5h", remainingFraction: 1 }, { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 1 }] }] });
      }
      return json({ access_token: "at-2", expires_in: 3600 });
    }) as unknown as typeof fetch;

    const upgraded = await pool("ANTIGRAVITY", "free", createAntigravityRefresher({ now: () => nowMs, fetchImpl }));
    await upgraded.repository.setAccountStatus((await upgraded.account()).id, "PAUSED", GATEWAY_FREE_PLAN_PAUSE_REASON);

    // Background usage poller re-checks free-paused accounts and restores renewed Google AI Pro accounts to ACTIVE.
    const poller = startAntigravityUsagePoller({ repository: upgraded.repository, pool: upgraded.accounts, intervalMs: 60_000, fetchImpl });
    try {
      await poller.runOnce();
    } finally {
      poller.stop();
    }
    expect(await upgraded.account()).toMatchObject({
      planType: "google-ai-pro",
      status: "ACTIVE",
      statusReason: null,
      quotaGroups: [{ key: "gemini", primaryWindow: { usedPercent: 0 }, secondaryWindow: { usedPercent: 0 } }]
    });

    // Account test action also unpauses a free-paused account that renewed its subscription, while preserving admin pauses.
    const tested = await pool("ANTIGRAVITY", "free", createAntigravityRefresher({ now: () => nowMs, fetchImpl }));
    await tested.repository.setAccountStatus((await tested.account()).id, "PAUSED", GATEWAY_FREE_PLAN_PAUSE_REASON);
    const res = await antigravityAccountActions({ repository: tested.repository, pool: tested.accounts, fetchImpl, now: () => nowMs }).test(await tested.account(), {});
    expect(res).toMatchObject({ ok: true, planType: "google-ai-pro" });
    expect(await tested.account()).toMatchObject({ planType: "google-ai-pro", status: "ACTIVE", statusReason: null });
  });

  it("reads a free Antigravity account's quota, and a refusal of that read is no fault of the account", async () => {
    const google = (quota: () => Response) => (async (url: string) => {
      if (String(url).includes("loadCodeAssist")) return json({ cloudaicompanionProject: "project-1", currentTier: { id: "free-tier" } });
      if (String(url).includes("retrieveUserQuota")) return quota();
      return json({ access_token: "at-2", expires_in: 3600 });
    }) as unknown as typeof fetch;
    const served = await pool("ANTIGRAVITY", "free", createAntigravityRefresher({ now: () => nowMs, fetchImpl: google(() => json({ groups: [{ displayName: "Gemini Models", buckets: [{ bucketId: "gemini-5h", window: "5h", remainingFraction: 0.5 }] }] })) }));
    await refreshAntigravityAccountUsage({ repository: served.repository, pool: served.accounts, account: await served.account(), fetchImpl: google(() => json({ groups: [{ displayName: "Gemini Models", buckets: [{ bucketId: "gemini-5h", window: "5h", remainingFraction: 0.5 }] }] })) });
    expect(await served.account()).toMatchObject({ planType: "free", status: "ACTIVE", quotaGroups: [{ key: "gemini", primaryWindow: { usedPercent: 50 } }] });

    const refused = await pool("ANTIGRAVITY", "free", createAntigravityRefresher({ now: () => nowMs, fetchImpl: google(() => json({}, 403)) }));
    await expect(refreshAntigravityAccountUsage({ repository: refused.repository, pool: refused.accounts, account: await refused.account(), fetchImpl: google(() => json({}, 403)) })).resolves.toBeNull();
    expect(await refused.account()).toMatchObject({ planType: "free", status: "ACTIVE" });
  });

  it("17/12: a free account Google asks to verify says so while Active, and its kept windows stop reading as room", async () => {
    let verify = true, quota = 403;
    const fetchImpl = (async (url: string) => {
      if (String(url).includes("loadCodeAssist")) return json({ cloudaicompanionProject: "project-1", currentTier: { id: "free-tier" },
        ...(verify ? { ineligibleTiers: [{ reasonCode: "VALIDATION_REQUIRED", validationErrorMessage: "Verify your account to continue.", tierId: "free-tier" }] } : {}) });
      if (String(url).includes("retrieveUserQuota")) return quota === 200 ? json({ groups: [{ displayName: "Gemini Models", buckets: [{ bucketId: "gemini-5h", window: "5h", remainingFraction: 0.75 }] }] }) : json({}, quota);
      return json({ access_token: "at-2", expires_in: 3600 });
    }) as unknown as typeof fetch;
    const free = await pool("ANTIGRAVITY", "free", createAntigravityRefresher({ now: () => nowMs, fetchImpl }));
    const { id } = await free.account();
    // The 9/12 reading: the week spent, its reset long past (read as 0% used, "Resetting now").
    await free.repository.saveUsageWindows(id, [{ quotaKey: "gemini", window: "PRIMARY", usedPercent: 100, resetAt: "2030-01-03T02:01:55Z", windowMinutes: 300 },
      { quotaKey: "gemini", window: "SECONDARY", usedPercent: 100, resetAt: "2030-01-03T02:01:59Z", windowMinutes: 10080 }]);
    const refresh = async () => { free.accounts.invalidate(); return refreshAntigravityAccountUsage({ repository: free.repository, pool: free.accounts, account: await free.account(), fetchImpl }); };

    // A server fault keeps the last reading; only Google's refusal clears it.
    quota = 503;
    await expect(refresh()).resolves.toBeNull();
    expect((await free.account()).quotaGroups?.[0]).toMatchObject({ primaryWindow: { usedPercent: 100 } });
    quota = 403;
    await expect(refresh()).resolves.toBeNull();
    const refused = await free.account();
    expect(refused).toMatchObject({ status: "ACTIVE", statusReason: "Google: Verify your account to continue. Sign in to this account at accounts.google.com and complete Google's verification." });
    expect(refused.quotaGroups?.[0]).toMatchObject({ key: "gemini", primaryWindow: { usedPercent: null, resetAt: null, windowMinutes: 300 }, secondaryWindow: { usedPercent: null, resetAt: null, windowMinutes: 10080 } });

    // Verified at Google: the reason goes and the quota reads again.
    verify = false; quota = 200;
    await refresh();
    expect(await free.account()).toMatchObject({ status: "ACTIVE", statusReason: null, quotaGroups: [{ key: "gemini", primaryWindow: { usedPercent: 25 } }] });
    // Another reason (an administrator's or a limit's) is never cleared by it.
    await free.repository.recordAccountState(id, { status: "ACTIVE", statusReason: "Noted by an administrator.", blockedUntil: null });
    await refresh();
    expect(await free.account()).toMatchObject({ statusReason: "Noted by an administrator." });
  });

  it("fails the account test when Google asks to verify the account (8/12 space_mailbox_4)", async () => {
    const fetchImpl = (async (url: string) => String(url).includes("loadCodeAssist")
      ? json({ ineligibleTiers: [{ reasonCode: "VALIDATION_REQUIRED", validationErrorMessage: "Verify your account to continue.", tierId: "free-tier" }] })
      : json({ access_token: "at-2", expires_in: 3600 })) as unknown as typeof fetch;
    const tested = await pool("ANTIGRAVITY", "free", createAntigravityRefresher({ now: () => nowMs, fetchImpl }));
    const res = await antigravityAccountActions({ repository: tested.repository, pool: tested.accounts, fetchImpl, now: () => nowMs }).test(await tested.account(), {});
    expect(res).toMatchObject({ ok: false, status: 403 });
    expect(res.error).toContain("Google: Verify your account to continue.");
  });

  it("extracts Google's validationUrl for browser verification and clears it once verified", async () => {
    let verify = true;
    const continueUrl = "https://accounts.google.com/v3/signin/continue?plt=token123&continue=https%3A%2F%2Fdevelopers.google.com%2Fgemini-code-assist%2Fauth%2Fauth_success_gemini";
    const fetchImpl = (async (url: string) => {
      if (String(url).includes("loadCodeAssist")) {
        return json({ cloudaicompanionProject: "project-1", currentTier: { id: "free-tier" },
          ...(verify ? { ineligibleTiers: [{ reasonCode: "VALIDATION_REQUIRED", validationErrorMessage: "Verify your account to continue.", validationUrl: continueUrl, tierId: "free-tier" }] } : {}) });
      }
      if (String(url).includes("retrieveUserQuota")) return json({ groups: [{ displayName: "Gemini Models", buckets: [{ bucketId: "gemini-5h", window: "5h", remainingFraction: 1 }] }] });
      return json({ access_token: "at-2", expires_in: 3600 });
    }) as unknown as typeof fetch;
    const tested = await pool("ANTIGRAVITY", "free", createAntigravityRefresher({ now: () => nowMs, fetchImpl }));
    const actions = antigravityAccountActions({ repository: tested.repository, pool: tested.accounts, fetchImpl, now: () => nowMs });
    expect(await actions.verifyUrl!(await tested.account())).toMatchObject({ verifyRequired: true, validationUrl: continueUrl });
    verify = false;
    expect(await actions.verifyUrl!(await tested.account())).toMatchObject({ verifyRequired: false, validationUrl: null });
  });

  it("pauses a Claude account whose profile now shows a free plan, and keeps the plan when the profile read fails", async () => {
    const claude = (profile: () => Response) => (async (url: string) => (String(url).includes("/oauth/profile") ? profile()
      : json({ access_token: "at-2", refresh_token: "rt-2", expires_in: 28_800 }))) as unknown as typeof fetch;
    const lapsed = await pool("CLAUDE", "max20x", createClaudeRefresher({ now: () => nowMs, fetchImpl: claude(() => json({ organization: { organization_type: "claude_free" } })) }));
    await expect(lapsed.accounts.credentials(await lapsed.account())).rejects.toMatchObject({ code: "free_plan_paused" });
    expect(await lapsed.account()).toMatchObject({ planType: "free", status: "PAUSED" });

    const transient = await pool("CLAUDE", "max20x", createClaudeRefresher({ now: () => nowMs, fetchImpl: claude(() => json({}, 500)) }));
    expect(await transient.accounts.credentials(await transient.account())).toMatchObject({ accessToken: "at-2" });
    expect(await transient.account()).toMatchObject({ planType: "max20x", status: "ACTIVE" });
  });
});
