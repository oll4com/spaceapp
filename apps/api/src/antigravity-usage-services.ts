import { readFile, readdir, readlink } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  antigravityUsageAccountListSchema,
  type AntigravityUsageAccount,
  type AntigravityUsageAccountList,
  type AntigravityUsageGroup
} from "@space/contracts";
import { SPACE_AGENT_HOME, SPACE_INSTALL_ROOT } from "@space/contracts";
import type { GatewayAccountRecord } from "@space/db";
import { emailsOutOfRotation } from "./gateway/account-rotation.js";
import { antigravityGatewaySample } from "./gateway/antigravity-quota-sample.js";

export const ANTIGRAVITY_CLIENT_ID =
  process.env.ANTIGRAVITY_CLIENT_ID ?? "";
export const ANTIGRAVITY_CLIENT_SECRET =
  process.env.ANTIGRAVITY_CLIENT_SECRET ?? "";
export const ANTIGRAVITY_QUOTA_URL =
  "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary";
export const ANTIGRAVITY_USER_QUOTA_URL =
  "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota";
export const ANTIGRAVITY_LOAD_CODE_ASSIST_URL =
  "https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist";
export const GOOGLE_OAUTH_TOKEN_URL =
  "https://oauth2.googleapis.com/token";

const usageCacheTtlMs = 60_000;

// Google lists quota groups only to the clients it knows (8/11: "Antigravity/1.2.3" got the Claude · GPT group alone, the installed
// CLI's "antigravity/cli/1.5.3" also Gemini and Gemini 4 Argon), so Space names the Antigravity CLI it runs, following its updates.
export async function antigravityUserAgent(versionsDir = `${SPACE_INSTALL_ROOT}/var/cli-versions/gemini`): Promise<string> {
  const version = basename(await readlink(join(versionsDir, "current")).catch(() => ""));
  return `antigravity/cli/${/^\d+\.\d+\.\d+$/.test(version) ? version : "1.5.3"}`;
}
const usageStaleFallbackMs = 10 * 60_000;
export const ANTIGRAVITY_FETCH_TIMEOUT_MS = 5_000;

export interface AntigravityProfileLocation {
  profileId: string;
  tokenPath: string;
}

export function extractEmailFromIdToken(
  idToken: string | null | undefined,
  idTokenEmail?: string | null | undefined
): string | null {
  if (idToken && typeof idToken === "string") {
    const parts = idToken.split(".");
    const rawPayload = parts[1];
    if (rawPayload) {
      try {
        let payload = rawPayload.replace(/-/g, "+").replace(/_/g, "/");
        while (payload.length % 4 !== 0) payload += "=";
        const decoded = Buffer.from(payload, "base64").toString("utf8");
        const claims = JSON.parse(decoded) as { email?: string };
        if (typeof claims.email === "string" && claims.email.includes("@")) return claims.email;
      } catch { /* not a decodable JWT payload: no email from it */ }
    }
  }
  return typeof idTokenEmail === "string" && idTokenEmail.includes("@") ? idTokenEmail.trim() : null;
}

function toPercent(fraction: unknown): number | null {
  if (typeof fraction !== "number" || !Number.isFinite(fraction)) return null;
  return Math.min(Math.max(Math.round(fraction * 1000) / 10, 0), 100);
}

export function parseAntigravityQuotaSummary(
  data: unknown,
  userQuotaData?: unknown,
  nowMs = Date.now()
): {
  gemini: AntigravityUsageGroup;
  claude: AntigravityUsageGroup;
  groups: Array<AntigravityUsageGroup & { id: string }>;
} {
  const emptyGroup = (displayName: string, description?: string): AntigravityUsageGroup => ({
    displayName,
    description: description ?? null,
    fiveHourRemainingPercent: null,
    fiveHourResetAt: null,
    weeklyRemainingPercent: null,
    weeklyResetAt: null
  });

  const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const groups = Array.isArray(record.groups) ? (record.groups as Array<Record<string, unknown>>) : [];

  const extractGroup = (groupData: Record<string, unknown> | undefined, defaultName: string): AntigravityUsageGroup => {
    if (!groupData) return emptyGroup(defaultName);
    // A disabled bucket (Google's "Disabled", e.g. a plan without a 5-hour limit) does not limit the group.
    const buckets = Array.isArray(groupData.buckets)
      ? (groupData.buckets as Array<Record<string, unknown>>).filter((b) => b?.disabled !== true)
      : [];
    const b5h = buckets.find(
      (b) => b.window === "5h" || (typeof b.bucketId === "string" && b.bucketId.includes("5h"))
    );
    const bWeekly = buckets.find(
      (b) => b.window === "weekly" || (typeof b.bucketId === "string" && b.bucketId.includes("weekly"))
    );
    return {
      // The schema's bounds, so one long text from Google cannot fail the whole list.
      displayName: (typeof groupData.displayName === "string" && groupData.displayName.trim() ? groupData.displayName : defaultName).slice(0, 120),
      description: typeof groupData.description === "string" ? groupData.description.slice(0, 500) : null,
      fiveHourRemainingPercent: toPercent(b5h?.remainingFraction),
      fiveHourResetAt: typeof b5h?.resetTime === "string" ? b5h.resetTime : null,
      weeklyRemainingPercent: toPercent(bWeekly?.remainingFraction),
      weeklyResetAt: typeof bWeekly?.resetTime === "string" ? bWeekly.resetTime : null
    };
  };

  // A group's id is its buckets' id without the window ("gemini-argon-wtu-weekly" → "gemini-argon-wtu").
  const groupKey = (g: Record<string, unknown>): string => {
    const bucket = (Array.isArray(g.buckets) ? (g.buckets as Array<Record<string, unknown>>) : [])[0];
    const id = String(bucket?.bucketId ?? "");
    const window = String(bucket?.window ?? "");
    const key = window && id.endsWith(`-${window}`) ? id.slice(0, -window.length - 1) : id.replace(/-[^-]*$/, "");
    return (key || String(g.displayName ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "group").slice(0, 120);
  };

  // "Gemini 4 Argon" also names Gemini: only the family group counts as Gemini.
  const geminiGroupData = groups.find((g) => groupKey(g) === "gemini")
    ?? groups.find((g) => /^gemini models?$/i.test(String(g.displayName ?? "").trim()));

  const claudeGroupData = groups.find((g) => groupKey(g) === "3p") ?? groups.find((g) => {
    const name = String(g.displayName ?? "").toLowerCase();
    const buckets = Array.isArray(g.buckets) ? (g.buckets as Array<Record<string, unknown>>) : [];
    return (
      name.includes("claude") ||
      name.includes("gpt") ||
      buckets.some((b) => String(b.bucketId ?? "").includes("3p"))
    );
  });

  const gemini = extractGroup(geminiGroupData, "Gemini Models");
  const claude = extractGroup(claudeGroupData, "Claude and GPT models");

  // retrieveUserQuotaSummary no longer lists the Gemini group; retrieveUserQuota reports each Gemini model's bucket.
  if (gemini.fiveHourRemainingPercent === null && gemini.weeklyRemainingPercent === null && userQuotaData && typeof userQuotaData === "object") {
    const rawBuckets = Array.isArray((userQuotaData as Record<string, unknown>).buckets)
      ? ((userQuotaData as Record<string, unknown>).buckets as Array<Record<string, unknown>>)
      : [];
    const geminiBuckets = rawBuckets.filter((b) => /^gemini/i.test(String(b?.modelId ?? "")) && toPercent(b?.remainingFraction) !== null);
    const weeklyOnly = claude.fiveHourRemainingPercent === null && claude.weeklyRemainingPercent !== null;
    const isWeekly = (b: Record<string, unknown>) =>
      b.window === "weekly" || weeklyOnly || (typeof b.resetTime === "string" && Date.parse(b.resetTime) - nowMs > 6 * 3_600_000);
    const tightestBucket = (items: Array<Record<string, unknown>>) =>
      items.reduce<Record<string, unknown> | undefined>(
        (best, cur) => (!best || (toPercent(cur.remainingFraction) ?? 100) < (toPercent(best.remainingFraction) ?? 100) ? cur : best),
        undefined
      );
    const b5h = tightestBucket(geminiBuckets.filter((b) => !isWeekly(b)));
    const bWeekly = tightestBucket(geminiBuckets.filter(isWeekly));
    if (b5h) {
      gemini.fiveHourRemainingPercent = toPercent(b5h.remainingFraction);
      gemini.fiveHourResetAt = typeof b5h.resetTime === "string" ? b5h.resetTime : null;
    }
    if (bWeekly) {
      gemini.weeklyRemainingPercent = toPercent(bWeekly.remainingFraction);
      gemini.weeklyResetAt = typeof bWeekly.resetTime === "string" ? bWeekly.resetTime : null;
    }
  }

  const hasData = (group: AntigravityUsageGroup) => group.fiveHourRemainingPercent !== null || group.weeklyRemainingPercent !== null;
  const listed = groups.map((g) => g === geminiGroupData ? { id: "gemini", ...gemini }
    : g === claudeGroupData ? { id: "claude", ...claude }
    : { id: groupKey(g), ...extractGroup(g, groupKey(g)) });
  if (!geminiGroupData && hasData(gemini)) listed.unshift({ id: "gemini", ...gemini });
  return { gemini, claude, groups: listed };
}

export async function discoverAntigravityProfiles(
  codexHome: string = `${SPACE_AGENT_HOME}/.codex`
): Promise<AntigravityProfileLocation[]> {
  const locations: AntigravityProfileLocation[] = [];
  const geminiRoot = join(codexHome, "space-gemini");

  const mainToken = join(geminiRoot, "home", ".gemini", "antigravity-cli", "antigravity-oauth-token");
  locations.push({ profileId: "main", tokenPath: mainToken });

  const profilesDir = join(geminiRoot, "profiles");
  try {
    const entries = await readdir(profilesDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith(".")) {
        locations.push({
          profileId: entry.name,
          tokenPath: join(profilesDir, entry.name, "home", ".gemini", "antigravity-cli", "antigravity-oauth-token")
        });
      }
    }
  } catch { /* no profiles directory: only the locations found so far */ }

  return locations;
}

export interface AntigravityUsageProviderOptions {
  codexHome?: string;
  fetchImpl?: typeof fetch;
  /** Per-upstream request bound; keeps a stalled Google endpoint from holding the toolbar request open. */
  fetchTimeoutMs?: number;
  now?: () => Date;
  profileLabels?: () => Promise<Map<string, string>>;
  gatewayAccounts?: () => Promise<GatewayAccountRecord[]>;
  /** Makes a profile's token group-readable again (the wrapper's profile-info runs as its owner); agy 1.5.28 rewrites it 0600. */
  restoreTokenAccess?: (profileId: string) => Promise<unknown>;
}

export function createAntigravityUsageAccountProvider(
  options: AntigravityUsageProviderOptions = {}
): () => Promise<AntigravityUsageAccountList> {
  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = options.now ?? (() => new Date());
  const codexHome = options.codexHome ?? `${SPACE_AGENT_HOME}/.codex`;
  const fetchTimeoutMs = options.fetchTimeoutMs ?? ANTIGRAVITY_FETCH_TIMEOUT_MS;

  let collectFailed = false;
  let cached: { value: AntigravityUsageAccountList; collectedAtMs: number } | null = null;
  let inFlight: Promise<AntigravityUsageAccountList> | null = null;
  // Refreshed tokens stay in memory: CLI panes share the token file, and rewriting it in place raced their launches into "Select login method".
  const refreshedTokens = new Map<string, { accessToken: string; expiresAtMs: number }>();

  async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), fetchTimeoutMs);
    try {
      return await fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchProfileUsage(
    loc: AntigravityProfileLocation,
    displayLabel: string
  ): Promise<AntigravityUsageAccount | null> {
    let tokenJsonStr: string;
    try {
      tokenJsonStr = await readFile(loc.tokenPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EACCES" || !options.restoreTokenAccess) return null;
      try {
        await options.restoreTokenAccess(loc.profileId);
        tokenJsonStr = await readFile(loc.tokenPath, "utf8");
      } catch {
        return null;
      }
    }

    let tokenData: { id_token?: string | null; id_token_email?: string | null; token?: { access_token?: string; refresh_token?: string; expiry?: string } } | null;
    try {
      tokenData = JSON.parse(tokenJsonStr);
    } catch {
      return null;
    }

    const email = extractEmailFromIdToken(tokenData?.id_token, tokenData?.id_token_email);
    let accessToken: string | null = tokenData?.token?.access_token ?? null;
    const refreshToken: string | null = tokenData?.token?.refresh_token ?? null;
    const expiryStr: string | null = tokenData?.token?.expiry ?? null;

    const expiryMs = expiryStr ? Date.parse(expiryStr) : Number.NaN;
    const currentMs = now().getTime();
    let needsRefresh =
      !accessToken ||
      !Number.isFinite(expiryMs) ||
      expiryMs <= currentMs + 120_000;
    const memo = refreshToken ? refreshedTokens.get(refreshToken) : undefined;
    if (needsRefresh && memo && memo.expiresAtMs > currentMs + 120_000) {
      accessToken = memo.accessToken;
      needsRefresh = false;
    }

    if (needsRefresh && refreshToken) {
      try {
        const body = new URLSearchParams({
          client_id: ANTIGRAVITY_CLIENT_ID,
          client_secret: ANTIGRAVITY_CLIENT_SECRET,
          refresh_token: refreshToken,
          grant_type: "refresh_token"
        });
        const refreshResp = await fetchWithTimeout(GOOGLE_OAUTH_TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: body.toString()
        });
        if (refreshResp.ok) {
          const refreshData = (await refreshResp.json()) as { access_token?: string; expires_in?: number };
          if (refreshData.access_token) {
            accessToken = refreshData.access_token;
            refreshedTokens.set(refreshToken, {
              accessToken: refreshData.access_token,
              expiresAtMs: currentMs + (refreshData.expires_in ?? 3600) * 1000
            });
          }
        }
      } catch { /* refresh failed: keep the stored access token */ }
    }

    const emptyGroup = (displayName: string): AntigravityUsageGroup => ({
      displayName,
      description: null,
      fiveHourRemainingPercent: null,
      fiveHourResetAt: null,
      weeklyRemainingPercent: null,
      weeklyResetAt: null
    });

    if (!accessToken) {
      return {
        id: loc.profileId,
        label: displayLabel,
        email,
        tier: null,
        status: "EXPIRED",
        gemini: emptyGroup("Gemini Models"),
        claude: emptyGroup("Claude and GPT models"),
        sampledAt: now().toISOString()
      };
    }

    try {
      const userAgent = await antigravityUserAgent();
      // Step 1: Call loadCodeAssist to discover the correct project and account tier.
      // This is required because retrieveUserQuotaSummary returns 403 for free-tier
      // accounts when called without a project, but succeeds when the correct project
      // (e.g. "aicode-consumers") is supplied in the request body.
      let quotaProject = "aicode-consumers";
      let tierLabel: string | null = null;

      try {
        const lcaResp = await fetchWithTimeout(ANTIGRAVITY_LOAD_CODE_ASSIST_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            "User-Agent": userAgent
          },
          body: JSON.stringify({
            metadata: { ideType: "IDE_UNSPECIFIED", platform: "PLATFORM_UNSPECIFIED", pluginType: "PLUGIN_UNSPECIFIED" }
          })
        });
        if (lcaResp.ok) {
          const lcaData = (await lcaResp.json()) as { cloudaicompanionProject?: unknown; paidTier?: { name?: string; id?: string }; currentTier?: { name?: unknown; id?: string } } | null;
          if (typeof lcaData?.cloudaicompanionProject === "string" && lcaData.cloudaicompanionProject) {
            quotaProject = lcaData.cloudaicompanionProject;
          }
          // Prefer paidTier name if it is a real paid tier, otherwise fall back to currentTier name
          const paidTierName: string | undefined = lcaData?.paidTier?.name;
          const paidTierId: string | undefined = lcaData?.paidTier?.id;
          if (paidTierName && paidTierId && paidTierId !== "free-tier") {
            tierLabel = paidTierName;
          } else if (typeof lcaData?.currentTier?.name === "string") {
            // The free tier is named after the product ("Antigravity"); show what it is instead.
            tierLabel = lcaData.currentTier.id === "free-tier" ? "Free" : lcaData.currentTier.name;
          }
        }
      } catch {
        // Non-fatal: fall back to default project and null tier
      }

      const quotaResp = await fetchWithTimeout(ANTIGRAVITY_QUOTA_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": userAgent
        },
        body: JSON.stringify({ project: quotaProject })
      });

      if (quotaResp.status === 401 || quotaResp.status === 403) {
        return {
          id: loc.profileId,
          label: displayLabel,
          email,
          tier: tierLabel,
          status: "UNLICENSED",
          gemini: emptyGroup("Gemini Models"),
          claude: emptyGroup("Claude and GPT models"),
          sampledAt: now().toISOString()
        };
      }

      if (!quotaResp.ok) {
        return {
          id: loc.profileId,
          label: displayLabel,
          email,
          tier: tierLabel,
          status: "ERROR",
          gemini: emptyGroup("Gemini Models"),
          claude: emptyGroup("Claude and GPT models"),
          sampledAt: now().toISOString()
        };
      }

      const quotaData = await quotaResp.json();
      let parsedGroups = parseAntigravityQuotaSummary(quotaData);
      if (parsedGroups.gemini.fiveHourRemainingPercent === null && parsedGroups.gemini.weeklyRemainingPercent === null) {
        const userQuotaResp = await fetchWithTimeout(ANTIGRAVITY_USER_QUOTA_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            "User-Agent": userAgent
          },
          body: JSON.stringify({ project: quotaProject })
        }).catch(() => null);
        if (userQuotaResp?.ok) {
          const userQuotaData = await userQuotaResp.json().catch(() => null);
          parsedGroups = parseAntigravityQuotaSummary(quotaData, userQuotaData, now().getTime());
        }
      }

      return {
        id: loc.profileId,
        label: displayLabel,
        email,
        tier: tierLabel,
        status: "CONNECTED",
        gemini: parsedGroups.gemini,
        claude: parsedGroups.claude,
        groups: parsedGroups.groups,
        sampledAt: now().toISOString()
      };
    } catch {
      return {
        id: loc.profileId,
        label: displayLabel,
        email,
        tier: null,
        status: "ERROR",
        gemini: emptyGroup("Gemini Models"),
        claude: emptyGroup("Claude and GPT models"),
        sampledAt: now().toISOString()
      };
    }
  }


  function unavailable(): AntigravityUsageAccountList {
    const current = now();
    if (cached && current.getTime() - cached.collectedAtMs <= usageStaleFallbackMs) {
      return antigravityUsageAccountListSchema.parse({
        ...cached.value,
        isStale: true,
        error: "Antigravity usage data is temporarily unavailable.",
        checkedAt: current.toISOString()
      });
    }
    return antigravityUsageAccountListSchema.parse({
      data: [],
      pagination: { page: 1, pageSize: 100, totalItems: 0, totalPages: 0 },
      source: "space-gemini-profiles",
      isStale: true,
      error: "Antigravity usage data is temporarily unavailable.",
      checkedAt: current.toISOString()
    });
  }

  async function collect(): Promise<AntigravityUsageAccountList> {
    const profiles = await discoverAntigravityProfiles(codexHome);
    const labels = options.profileLabels ? await options.profileLabels().catch(() => new Map()) : new Map();

    const results = await Promise.all(
      profiles.map((loc) => {
        const configuredLabel = labels.get(loc.profileId);
        const label = configuredLabel || loc.profileId;
        return fetchProfileUsage(loc, label);
      })
    );

    const data = results.filter((r): r is AntigravityUsageAccount => r !== null);
    // Sort so connected/active accounts appear with priority, and alphabetically by email/label
    data.sort((a, b) => {
      if (a.status === "CONNECTED" && b.status !== "CONNECTED") return -1;
      if (a.status !== "CONNECTED" && b.status === "CONNECTED") return 1;
      return (a.email || a.label).localeCompare(b.email || b.label);
    });

    const collectedAt = now();
    const value = antigravityUsageAccountListSchema.parse({
      data,
      pagination: { page: 1, pageSize: 100, totalItems: data.length, totalPages: data.length ? 1 : 0 },
      source: "space-gemini-profiles",
      isStale: false,
      error: null,
      checkedAt: collectedAt.toISOString()
    });

    cached = { value, collectedAtMs: collectedAt.getTime() };
    return value;
  }

  function refresh(): Promise<AntigravityUsageAccountList> {
    if (inFlight) return inFlight;
    const request = collect().then((value) => {
      collectFailed = false;
      return value;
    }, () => {
      collectFailed = true;
      return unavailable();
    });
    inFlight = request;
    const clear = () => {
      if (inFlight === request) inFlight = null;
    };
    void request.then(clear, clear);
    return request;
  }

  async function current(): Promise<AntigravityUsageAccountList> {
    // The last sample answers at once and an old one starts a fresh collection; a sample past the stale window is dropped
    // only while collecting keeps failing.
    if (!cached) return refresh();
    const ageMs = now().getTime() - cached.collectedAtMs;
    if (ageMs > usageCacheTtlMs) void refresh();
    return ageMs > usageStaleFallbackMs && collectFailed ? unavailable() : cached.value;
  }

  // Applied on every read, not cached: pausing an account in Space Gateway hides it at once.
  return async () => {
    const list = await current();
    const inventory = await options.gatewayAccounts?.().catch(() => null);
    if (!inventory) return list;
    const clock = now().getTime();
    const gatewayAccounts = inventory.filter((account) => account.provider === "ANTIGRAVITY").map((account) => antigravityGatewaySample(account, clock));
    const hidden = emailsOutOfRotation(inventory, "ANTIGRAVITY", clock);
    const isHidden = (account: AntigravityUsageAccount) => Boolean(account.email && hidden.has(account.email.trim().toLowerCase()));
    const data = list.data.filter((account) => !isHidden(account));
    if (data.length === list.data.length) return { ...list, gatewayAccounts };
    const outOfRotation = list.data.filter(isHidden).map((account) => ({ ...account, gatewayStatus: hidden.get(account.email!.trim().toLowerCase()) }));
    return antigravityUsageAccountListSchema.parse({
      ...list, data, outOfRotation, gatewayAccounts, pagination: { ...list.pagination, totalItems: data.length, totalPages: data.length ? 1 : 0 }
    });
  };
}

/** The gemini pane open check (room catalog) and Nous's provider advice both read this, so the advice never says "use now" for a pane the open refuses. */
export function geminiPaneQuota(usage: AntigravityUsageAccountList | null): { allowed: boolean; reason: string } {
  if (!usage?.data || usage.data.length === 0 || usage.error) return { allowed: true, reason: "Quota check deferred (telemetry unavailable)." };
  const hasQuota = usage.data.some((a) => {
    if (a.status !== "CONNECTED") return false;
    const rem5h = a.gemini?.fiveHourRemainingPercent;
    const remWeekly = a.gemini?.weeklyRemainingPercent;
    return (rem5h === null || rem5h > 0) && (remWeekly === null || remWeekly > 0);
  });
  return { allowed: hasQuota, reason: hasQuota ? "Quota available" : "No Google account has available Gemini quota." };
}
