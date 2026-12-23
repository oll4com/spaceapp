import { readFile } from "node:fs/promises";
import { createSign } from "node:crypto";
import {
  type ApiProviderAccount,
  type ApiProviderAccountList,
  type GatewayAccount,
  type GatewayAnthropicBillingReport,
  type GatewayFreeLedger,
  type GatewayProvider,
  type GatewaySettings,
  type GatewaySharedCredit,
  gatewayFreeLedgerLine
} from "@space/contracts";
import { readAzureAccountCredits } from "./gateway/azure-account-credits.js";
import { GATEWAY_FREE_POOL_NAMES } from "./gateway/free-ledger.js";
import type { GatewayAccountRecord } from "@space/db";
import { anthropicMonthSpendUsd, claudeApiKeyStopped } from "./claude-usage-services.js";
import { getLastKnownJevCredits } from "./room-decisions.js";
import { SPACE_AGENT_HOME, SPACE_INSTALL_ROOT } from "@space/contracts";

const CACHE_TTL_MS = 60_000;
const FETCH_TIMEOUT_MS = 6_000;
const DEFAULT_THB_PER_USD = 33.13;

export interface GoogleServiceAccountKey {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

interface ProviderKeys {
  deepseek?: string;
  openrouter?: string;
  vercel?: string;
  google?: string;
  googleSa?: GoogleServiceAccountKey;
  openai?: string;
  jev?: string;
  make?: string;
}

export async function discoverApiProviderKeys(): Promise<ProviderKeys> {
  const keys: ProviderKeys = {};

  // 1. Process environment
  if (process.env.DEEPSEEK_API_KEY) keys.deepseek = process.env.DEEPSEEK_API_KEY.trim();
  if (process.env.OPENROUTER_API_KEY) keys.openrouter = process.env.OPENROUTER_API_KEY.trim();
  if (process.env.AI_GATEWAY_API_KEY) keys.vercel = process.env.AI_GATEWAY_API_KEY.trim();
  if (process.env.GEMINI_API_KEY) keys.google = process.env.GEMINI_API_KEY.trim();
  if (process.env.GOOGLE_API_KEY && !keys.google) keys.google = process.env.GOOGLE_API_KEY.trim();
  if (process.env.OPENAI_API_KEY) keys.openai = process.env.OPENAI_API_KEY.trim();
  if (process.env.SPACE_JEV_API_KEY) keys.jev = process.env.SPACE_JEV_API_KEY.trim();
  if (process.env.JEV_API_KEY && !keys.jev) keys.jev = process.env.JEV_API_KEY.trim();

  // 2. Reasonix .env file
  try {
    const raw = await readFile(`${SPACE_AGENT_HOME}/.reasonix/.env`, "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim();
      if (!val) continue;

      if (key === "DEEPSEEK_API_KEY" && !keys.deepseek) keys.deepseek = val;
      else if (key === "OPENROUTER_API_KEY" && !keys.openrouter) keys.openrouter = val;
      else if (key === "AI_GATEWAY_API_KEY" && !keys.vercel) keys.vercel = val;
      else if ((key === "GEMINI_API_KEY" || key === "GOOGLE_API_KEY") && !keys.google) keys.google = val;
      else if ((key === "SPACE_JEV_API_KEY" || key === "JEV_API_KEY") && !keys.jev) keys.jev = val;
    }
  } catch { /* no Reasonix .env: the key sources below still apply */ }

  // 3. Fallback DeepSeek credential file
  if (!keys.deepseek) {
    for (const file of [
      process.env.SPACE_DEEPSEEK_KEY_FILE,
      `${SPACE_INSTALL_ROOT}/secrets/space-deepseek.key`,
      `${SPACE_INSTALL_ROOT}/secrets/space-deepseek-voice.key`,
      `${SPACE_AGENT_HOME}/.codex/space-deepseek/credentials/api-key`,
      `${SPACE_AGENT_HOME}/.config/opencode/deepseek.token`
    ]) {
      if (!file) continue;
      try {
        const raw = await readFile(file, "utf8");
        const val = raw.trim();
        if (val) {
          keys.deepseek = val;
          break;
        }
      } catch { /* missing or unreadable key file: try the next one */ }
    }
  }

  // 3b. Fallback OpenRouter credential file
  if (!keys.openrouter) {
    for (const file of [
      process.env.SPACE_OPENROUTER_KEY_FILE,
      `${SPACE_INSTALL_ROOT}/secrets/space-openrouter.key`,
      `${SPACE_INSTALL_ROOT}/secrets/space-openrouter-voice.key`,
      `${SPACE_AGENT_HOME}/.config/opencode/openrouter.token`
    ]) {
      if (!file) continue;
      try {
        const raw = await readFile(file, "utf8");
        const val = raw.trim();
        if (val) {
          keys.openrouter = val;
          break;
        }
      } catch { /* missing or unreadable key file: try the next one */ }
    }
  }

  // 4. Fallback Google Gemini secret keys
  if (!keys.google) {
    for (const file of [
      process.env.SPACE_GOOGLE_VOICE_KEY_FILE,
      process.env.SPACE_GEMINI_VOICE_KEY_FILE,
      `${SPACE_INSTALL_ROOT}/secrets/space-google-voice.key`,
      `${SPACE_INSTALL_ROOT}/secrets/space-gemini-voice.key`
    ]) {
      if (!file) continue;
      try {
        const raw = await readFile(file, "utf8");
        const val = raw.trim();
        if (val) {
          keys.google = val;
          break;
        }
      } catch { /* missing or unreadable key file: try the next one */ }
    }
  }

  // 5. Fallback OpenAI secret key
  if (!keys.openai) {
    try {
      const raw = await readFile(`${SPACE_INSTALL_ROOT}/secrets/space-openai-voice.key`, "utf8");
      const val = raw.trim();
      if (val) keys.openai = val;
    } catch { /* no OpenAI voice key file */ }
  }

  // 6. Fallback Vercel secret key
  if (!keys.vercel) {
    try {
      const raw = await readFile(`${SPACE_INSTALL_ROOT}/secrets/space-vercel-voice.key`, "utf8");
      const val = raw.trim();
      if (val) keys.vercel = val;
    } catch { /* no Vercel voice key file */ }
  }

  // 7. Google Cloud Service Account JSON
  try {
    const saPath = process.env.SPACE_GOOGLE_SA_FILE || `${SPACE_INSTALL_ROOT}/secrets/space-google-sa.json`;
    const raw = await readFile(saPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed.project_id && parsed.client_email && parsed.private_key) {
      keys.googleSa = {
        project_id: parsed.project_id,
        client_email: parsed.client_email,
        private_key: parsed.private_key,
        token_uri: parsed.token_uri
      };
    }
  } catch { /* no or unreadable service-account JSON: Google Cloud usage stays off */ }

  // 8. Fallback Jev TypeSafe secret key
  if (!keys.jev) {
    for (const file of [
      process.env.SPACE_JEV_TOKEN_FILE,
      `${SPACE_INSTALL_ROOT}/secrets/space-jev.key`,
      `${SPACE_INSTALL_ROOT}/secrets/space-jevtypesafe.key`,
      `${SPACE_AGENT_HOME}/.config/opencode/jev.token`
    ]) {
      if (!file) continue;
      try {
        const raw = await readFile(file, "utf8");
        const val = raw.trim();
        if (val) {
          keys.jev = val;
          break;
        }
      } catch { /* missing or unreadable key file: try the next one */ }
    }
  }

  // 9. Make (the API runs as `space`: the Vault's copy in the agent home is readable only by its own user).
  if (process.env.MAKE_API_KEY) keys.make = process.env.MAKE_API_KEY.trim();
  for (const file of [process.env.SPACE_MAKE_KEY_FILE, `${SPACE_INSTALL_ROOT}/secrets/space-make.key`, `${SPACE_AGENT_HOME}/.config/space/make-api.key`]) {
    if (keys.make || !file) continue;
    keys.make = (await readFile(file, "utf8").catch(() => "")).trim() || undefined;
  }

  return keys;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = FETCH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function queryDeepSeek(apiKey: string): Promise<ApiProviderAccount> {
  const sampledAt = new Date().toISOString();
  try {
    const res = await fetchWithTimeout("https://api.deepseek.com/user/balance", {
      headers: { Authorization: `Bearer ${apiKey}` }
    });
    if (!res.ok) {
      return {
        id: "deepseek",
        providerId: "deepseek",
        label: "DeepSeek",
        status: "ERROR",
        balance: null,
        currency: null,
        detail: `HTTP error ${res.status}: ${res.statusText}`,
        sampledAt
      };
    }
    const json = (await res.json()) as {
      is_available?: boolean;
      balance_infos?: Array<{
        currency: string;
        total_balance: string;
        granted_balance: string;
        topped_up_balance: string;
      }>;
    };
    const usdInfo = json.balance_infos?.find((b) => b.currency.toUpperCase() === "USD") ?? json.balance_infos?.[0];
    const total = usdInfo ? parseFloat(usdInfo.total_balance) : 0;
    const currency = usdInfo?.currency?.toUpperCase() ?? "USD";
    const balanceStr = `$${total.toFixed(2)}`;
    const toppedUp = usdInfo ? parseFloat(usdInfo.topped_up_balance) : 0;
    const granted = usdInfo ? parseFloat(usdInfo.granted_balance) : 0;

    let detail = `Topped up: $${toppedUp.toFixed(2)}`;
    if (granted > 0) detail += ` · Granted: $${granted.toFixed(2)}`;
    if (json.is_available === false) detail += " (Unavailable)";

    return {
      id: "deepseek",
      providerId: "deepseek",
      label: "DeepSeek",
      status: json.is_available !== false ? "CONNECTED" : "EXHAUSTED",
      balance: balanceStr,
      currency,
      detail,
      models: ["deepseek-chat", "deepseek-reasoner"],
      sampledAt
    };
  } catch (err) {
    return {
      id: "deepseek",
      providerId: "deepseek",
      label: "DeepSeek",
      status: "ERROR",
      balance: null,
      currency: null,
      detail: (err as Error | undefined)?.message || "Failed to reach DeepSeek API",
      sampledAt
    };
  }
}

async function queryOpenRouter(apiKey: string): Promise<ApiProviderAccount> {
  const sampledAt = new Date().toISOString();
  try {
    const [creditsRes, keyRes] = await Promise.all([
      fetchWithTimeout("https://openrouter.ai/api/v1/credits", {
        headers: { Authorization: `Bearer ${apiKey}` }
      }),
      fetchWithTimeout("https://openrouter.ai/api/v1/auth/key", {
        headers: { Authorization: `Bearer ${apiKey}` }
      })
    ]);

    if (!creditsRes.ok) {
      return {
        id: "openrouter",
        providerId: "openrouter",
        label: "OpenRouter",
        status: "ERROR",
        balance: null,
        currency: null,
        detail: `HTTP error ${creditsRes.status}: ${creditsRes.statusText}`,
        sampledAt
      };
    }

    const creditsJson = (await creditsRes.json()) as {
      data?: {
        total_credits?: number;
        total_usage?: number;
      };
    };

    let freeReqs: { used: number; limit: number; remaining: number } | null = null;
    if (keyRes.ok) {
      try {
        const keyJson = (await keyRes.json()) as {
          data?: {
            free_model_daily_requests?: { used: number; limit: number; remaining: number };
          };
        };
        if (keyJson.data?.free_model_daily_requests) {
          freeReqs = keyJson.data.free_model_daily_requests;
        }
      } catch { /* unreadable key body: free-request counts stay unknown */ }
    }

    const totalCredits = creditsJson.data?.total_credits ?? 0;
    const totalUsage = creditsJson.data?.total_usage ?? 0;
    const remaining = Math.max(0, totalCredits - totalUsage);
    const balanceStr = `$${remaining.toFixed(2)}`;

    let detail = `Credits: $${totalCredits.toFixed(2)} · Used: $${totalUsage.toFixed(2)}`;
    if (freeReqs) {
      detail += ` · Free: ${freeReqs.remaining}/${freeReqs.limit} daily`;
    }

    const hasCapacity = remaining > 0 || (freeReqs != null && freeReqs.remaining > 0);

    return {
      id: "openrouter",
      providerId: "openrouter",
      label: "OpenRouter",
      status: hasCapacity ? "CONNECTED" : "EXHAUSTED",
      balance: balanceStr,
      currency: "USD",
      usage: `$${totalUsage.toFixed(2)}`,
      limit: `$${totalCredits.toFixed(2)}`,
      remainingPercent: totalCredits > 0 ? Math.min(100, Math.max(0, Math.round((remaining / totalCredits) * 100))) : 0,
      detail,
      sampledAt
    };
  } catch (err) {
    return {
      id: "openrouter",
      providerId: "openrouter",
      label: "OpenRouter",
      status: "ERROR",
      balance: null,
      currency: null,
      detail: (err as Error | undefined)?.message || "Failed to reach OpenRouter API",
      sampledAt
    };
  }
}

async function queryVercelGateway(apiKey: string): Promise<ApiProviderAccount> {
  const sampledAt = new Date().toISOString();
  try {
    const [creditsRes, userRes] = await Promise.all([
      fetchWithTimeout("https://ai-gateway.vercel.sh/v1/credits", {
        headers: { Authorization: `Bearer ${apiKey}` }
      }),
      fetchWithTimeout("https://api.vercel.com/v2/user", {
        headers: { Authorization: `Bearer ${apiKey}` }
      })
    ]);

    let email = "operator@space.local";
    let isLimited = false;
    if (userRes.ok) {
      try {
        const userJson = (await userRes.json()) as {
          user?: { email?: string; username?: string; limited?: boolean };
        };
        email = userJson.user?.email || userJson.user?.username || email;
        isLimited = userJson.user?.limited ?? false;
      } catch { /* unreadable user body: keep the default email and limited=false */ }
    }

    if (creditsRes.ok) {
      const creditsJson = (await creditsRes.json()) as {
        balance?: string | number;
        total_used?: string | number;
      };
      const balanceNum =
        typeof creditsJson.balance === "number"
          ? creditsJson.balance
          : parseFloat(creditsJson.balance || "0");
      const usedNum =
        typeof creditsJson.total_used === "number"
          ? creditsJson.total_used
          : parseFloat(creditsJson.total_used || "0");
      const totalCredits = Math.round((balanceNum + usedNum) * 100) / 100;
      const remainingPercent =
        totalCredits > 0
          ? Math.min(100, Math.max(0, Math.round((balanceNum / totalCredits) * 100)))
          : 0;
      const balanceStr = `$${balanceNum.toFixed(2)}`;
      const usageStr = `$${usedNum.toFixed(2)}`;
      const limitStr = `$${totalCredits.toFixed(2)}`;

      const detail = `Credits: ${limitStr} · Used: ${usageStr} · Account: ${email}${isLimited ? " (Limited tier)" : ""}`;

      return {
        id: "vercel-gateway",
        providerId: "vercel-gateway",
        label: "Vercel AI Gateway",
        status: balanceNum > 0 ? "CONNECTED" : "EXHAUSTED",
        balance: balanceStr,
        currency: "USD",
        usage: usageStr,
        limit: limitStr,
        remainingPercent,
        detail,
        sampledAt
      };
    }

    if (userRes.ok) {
      return {
        id: "vercel-gateway",
        providerId: "vercel-gateway",
        label: "Vercel AI Gateway",
        status: "CONNECTED",
        balance: "Connected",
        currency: null,
        detail: `Account: ${email}${isLimited ? " (Limited tier)" : ""}`,
        sampledAt
      };
    }

    return {
      id: "vercel-gateway",
      providerId: "vercel-gateway",
      label: "Vercel AI Gateway",
      status: "ERROR",
      balance: null,
      currency: null,
      detail: `HTTP error ${creditsRes.status}: ${creditsRes.statusText}`,
      sampledAt
    };
  } catch (err) {
    return {
      id: "vercel-gateway",
      providerId: "vercel-gateway",
      label: "Vercel AI Gateway",
      status: "ERROR",
      balance: null,
      currency: null,
      detail: (err as Error | undefined)?.message || "Failed to reach Vercel API",
      sampledAt
    };
  }
}

let cachedGoogleSaToken: { token: string; expiresAtMs: number } | null = null;

async function getGoogleSaAccessToken(sa: GoogleServiceAccountKey): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedGoogleSaToken && Date.now() < cachedGoogleSaToken.expiresAtMs - 300_000) {
    return cachedGoogleSaToken.token;
  }

  const header = { alg: "RS256", typ: "JWT" };
  const scopes = [
    "https://www.googleapis.com/auth/monitoring.read",
    "https://www.googleapis.com/auth/cloud-platform",
    "https://www.googleapis.com/auth/cloud-billing.readonly"
  ];
  const claim = {
    iss: sa.client_email,
    scope: scopes.join(" "),
    aud: sa.token_uri || "https://oauth2.googleapis.com/token",
    exp: nowSec + 3600,
    iat: nowSec
  };

  const b64url = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const unsigned = `${b64url(header)}.${b64url(claim)}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  const signature = signer.sign(sa.private_key, "base64url");
  const jwt = `${unsigned}.${signature}`;

  const res = await fetchWithTimeout("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });

  if (!res.ok) throw new Error(`Google SA auth HTTP ${res.status}`);
  const json = (await res.json()) as { access_token: string; expires_in?: number };
  cachedGoogleSaToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + (json.expires_in || 3600) * 1000
  };
  return cachedGoogleSaToken.token;
}

interface BigQueryBillingData {
  datasetFound: boolean;
  tableFound: boolean;
  totalCost?: number;
  geminiCost?: number;
  currency?: string;
}

interface GoogleCloudTelemetry {
  projectId: string;
  requests24h?: number;
  requests7d?: number;
  requestsMonth?: number;
  outputTokensMonth?: number;
  estimatedCostUsd?: number | null;
  billingAccountId?: string | null;
  billingEnabled?: boolean;
  bigquery?: BigQueryBillingData;
}

async function fetchBigQueryBilling(
  sa: GoogleServiceAccountKey,
  token: string
): Promise<BigQueryBillingData> {
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json"
  };

  try {
    const tablesRes = await fetchWithTimeout(
      `https://bigquery.googleapis.com/bigquery/v2/projects/${sa.project_id}/datasets/billing_export/tables`,
      { headers }
    );

    if (!tablesRes.ok) {
      return { datasetFound: false, tableFound: false };
    }

    const tablesData = (await tablesRes.json()) as {
      tables?: Array<{ tableReference?: { tableId?: string } }>;
    };

    const tables = tablesData.tables || [];
    const billingTable = tables.find(
      (t) =>
        t.tableReference?.tableId?.startsWith("gcp_billing_export_v1") ||
        t.tableReference?.tableId?.startsWith("gcp_billing_export_resource_v1")
    );

    if (!billingTable?.tableReference?.tableId) {
      return { datasetFound: true, tableFound: false };
    }

    const tableId = billingTable.tableReference.tableId;
    const query = `
      SELECT
        COALESCE(SUM(cost), 0) AS total_cost,
        currency,
        COALESCE(SUM(CASE WHEN LOWER(service.description) LIKE '%generative%' OR LOWER(service.description) LIKE '%gemini%' THEN cost ELSE 0 END), 0) AS gemini_cost
      FROM \`${sa.project_id}.billing_export.${tableId}\`
      WHERE invoice.month = FORMAT_DATE('%Y%m', CURRENT_DATE())
      GROUP BY currency
      LIMIT 1
    `;

    const queryRes = await fetchWithTimeout(
      `https://bigquery.googleapis.com/bigquery/v2/projects/${sa.project_id}/queries`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ query, useLegacySql: false, timeoutMs: 8000 })
      }
    );

    if (!queryRes.ok) {
      return { datasetFound: true, tableFound: true };
    }

    const queryData = (await queryRes.json()) as {
      rows?: Array<{ f?: Array<{ v?: string }> }>;
    };

    if (queryData.rows && queryData.rows.length > 0 && queryData.rows[0]) {
      const row = queryData.rows[0].f;
      const totalCost = parseFloat(row?.[0]?.v || "0");
      const currency = row?.[1]?.v || "USD";
      const geminiCost = parseFloat(row?.[2]?.v || "0");
      return {
        datasetFound: true,
        tableFound: true,
        totalCost,
        geminiCost,
        currency
      };
    }

    return { datasetFound: true, tableFound: true, totalCost: 0, geminiCost: 0, currency: "USD" };
  } catch {
    return { datasetFound: false, tableFound: false };
  }
}

async function fetchGoogleCloudTelemetry(sa: GoogleServiceAccountKey): Promise<GoogleCloudTelemetry | null> {
  try {
    const token = await getGoogleSaAccessToken(sa);
    const headers = { Authorization: `Bearer ${token}` };
    const endTime = new Date().toISOString();
    const startTime24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const startTime7d = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();

    const filter = encodeURIComponent(`metric.type = "serviceruntime.googleapis.com/api/request_count"`);
    const [res24h, res7d, billingRes, bqData] = await Promise.all([
      fetchWithTimeout(
        `https://monitoring.googleapis.com/v3/projects/${sa.project_id}/timeSeries?filter=${filter}&interval.startTime=${startTime24h}&interval.endTime=${endTime}`,
        { headers }
      ).catch(() => null),
      fetchWithTimeout(
        `https://monitoring.googleapis.com/v3/projects/${sa.project_id}/timeSeries?filter=${filter}&interval.startTime=${startTime7d}&interval.endTime=${endTime}`,
        { headers }
      ).catch(() => null),
      fetchWithTimeout(
        `https://cloudbilling.googleapis.com/v1/projects/${sa.project_id}/billingInfo`,
        { headers }
      ).catch(() => null),
      fetchBigQueryBilling(sa, token).catch(() => undefined)
    ]);

    let requests24h = 0;
    if (res24h?.ok) {
      const data = (await res24h.json()) as {
        timeSeries?: Array<{ points?: Array<{ value?: { int64Value?: string } }> }>;
      };
      for (const ts of data.timeSeries || []) {
        for (const p of ts.points || []) {
          requests24h += parseInt(p.value?.int64Value || "0", 10);
        }
      }
    }

    let requests7d = 0;
    if (res7d?.ok) {
      const data = (await res7d.json()) as {
        timeSeries?: Array<{ points?: Array<{ value?: { int64Value?: string } }> }>;
      };
      for (const ts of data.timeSeries || []) {
        for (const p of ts.points || []) {
          requests7d += parseInt(p.value?.int64Value || "0", 10);
        }
      }
    }

    let billingAccountId: string | null = null;
    let billingEnabled = false;
    if (billingRes?.ok) {
      const billingData = (await billingRes.json()) as {
        billingAccountName?: string;
        billingEnabled?: boolean;
      };
      billingAccountId = billingData.billingAccountName?.replace("billingAccounts/", "") ?? null;
      billingEnabled = billingData.billingEnabled ?? false;
    }

    // Monthly requests: filter only generativelanguage.googleapis.com
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const geminiFilter = encodeURIComponent(
      `metric.type = "serviceruntime.googleapis.com/api/request_count" AND resource.labels.service = "generativelanguage.googleapis.com"`
    );
    let requestsMonth = 0;
    let outputTokensMonth = 0;
    let estimatedCostUsd: number | null = null;

    try {
      const [monthRes, tokenRes] = await Promise.all([
        fetchWithTimeout(
          `https://monitoring.googleapis.com/v3/projects/${sa.project_id}/timeSeries` +
            `?filter=${geminiFilter}` +
            `&interval.startTime=${monthStart}&interval.endTime=${endTime}` +
            `&aggregation.alignmentPeriod=2592000s&aggregation.perSeriesAligner=ALIGN_SUM`,
          { headers }
        ).catch(() => null),
        fetchWithTimeout(
          `https://monitoring.googleapis.com/v3/projects/${sa.project_id}/timeSeries` +
            `?filter=${encodeURIComponent('metric.type = "generativelanguage.googleapis.com/generate_content_usage_output_token_count"')}` +
            `&interval.startTime=${monthStart}&interval.endTime=${endTime}` +
            `&aggregation.alignmentPeriod=2592000s&aggregation.perSeriesAligner=ALIGN_SUM`,
          { headers }
        ).catch(() => null)
      ]);

      if (monthRes?.ok) {
        const data = (await monthRes.json()) as {
          timeSeries?: Array<{ points?: Array<{ value?: { int64Value?: string } }> }>;
        };
        for (const ts of data.timeSeries || []) {
          for (const p of ts.points || []) {
            const v = parseInt(p.value?.int64Value || "0", 10);
            if (!isNaN(v)) requestsMonth += v;
          }
        }
      }

      if (tokenRes?.ok) {
        const data = (await tokenRes.json()) as {
          timeSeries?: Array<{
            metric?: { labels?: Record<string, string> };
            points?: Array<{ value?: { int64Value?: string } }>;
          }>;
        };
        for (const ts of data.timeSeries || []) {
          for (const p of ts.points || []) {
            const v = parseInt(p.value?.int64Value || "0", 10);
            if (!isNaN(v)) outputTokensMonth += v;
          }
        }
        if (outputTokensMonth > 0) {
          estimatedCostUsd = Math.round((outputTokensMonth / 1_000_000) * 0.40 * 10000) / 10000;
        }
      }
    } catch { /* Monitoring API unreachable or unreadable: monthly counts stay 0, cost unknown */ }

    return {
      projectId: sa.project_id,
      requests24h,
      requests7d,
      requestsMonth,
      outputTokensMonth,
      estimatedCostUsd,
      billingAccountId,
      billingEnabled,
      bigquery: bqData
    };
  } catch {
    return null;
  }
}

async function queryGoogleGemini(
  apiKey?: string,
  sa?: GoogleServiceAccountKey
): Promise<ApiProviderAccount> {
  const sampledAt = new Date().toISOString();
  try {
    const [res, cloudTelemetry] = await Promise.all([
      apiKey
        ? fetchWithTimeout(
            `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
          )
        : Promise.resolve(null),
      sa ? fetchGoogleCloudTelemetry(sa) : Promise.resolve(null)
    ]);

    if (apiKey && res && !res.ok && !cloudTelemetry) {
      return {
        id: "google-gemini",
        providerId: "google",
        label: "Google Gemini (WebSocket / API)",
        status: "ERROR",
        balance: null,
        currency: null,
        detail: `HTTP error ${res.status}: ${res.statusText}`,
        sampledAt
      };
    }

    let modelCount = 50;
    if (res?.ok) {
      const data = (await res.json()) as {
        models?: Array<{ name: string; displayName?: string }>;
      };
      modelCount = data.models?.length ?? 50;
    }

    const selectedModels = [
      "gemini-4-live",
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-2.5-pro"
    ];

    let balanceStr = "Pay-as-you-go";
    let usageStr = "Gemini 4 Live · Aoede";
    let limitStr = "Standard Tier";
    let currency: string | null = "USD";
    let detailStr = `Gemini 3.8 Live (Aoede) · Realtime WebSocket & Generative API (${modelCount} models · Pay-as-you-go)`;

    if (cloudTelemetry) {
      const r24 = cloudTelemetry.requests24h ?? 0;
      const r7d = cloudTelemetry.requests7d ?? 0;
      const now = new Date();
      const monthName = now.toLocaleString("en-US", { month: "long" });

      const bq = cloudTelemetry.bigquery;
      if (bq?.tableFound && bq.totalCost !== undefined) {
        if (bq.currency === "THB") {
          const thbRate =
            parseFloat(process.env.SPACE_THB_PER_USD || "") || DEFAULT_THB_PER_USD;
          const geminiCostUsd = (bq.geminiCost ?? 0) / thbRate;
          const totalCostUsd = (bq.totalCost ?? 0) / thbRate;
          currency = "USD";
          balanceStr = `$${geminiCostUsd.toFixed(2)}`;
          limitStr = `${monthName} MTD`;
          usageStr = `Gemini: $${geminiCostUsd.toFixed(2)} (฿${(bq.geminiCost ?? 0).toFixed(2)}) · Total GCP: $${totalCostUsd.toFixed(2)}`;
        } else {
          const symbol = bq.currency === "EUR" ? "€" : "$";
          currency = bq.currency || "USD";
          balanceStr = `${symbol}${bq.geminiCost?.toFixed(2) ?? "0.00"}`;
          limitStr = `${monthName} MTD`;
          usageStr = `Gemini: ${symbol}${bq.geminiCost?.toFixed(2) ?? "0.00"} · Total GCP: ${symbol}${bq.totalCost.toFixed(2)}`;
        }
      } else if (bq?.datasetFound) {
        balanceStr = "Pay-as-you-go";
        limitStr = `${r24} reqs (24h)`;
        usageStr = `${r24} reqs (24h) · ${r7d} reqs (7d)`;
      } else {
        balanceStr = "Pay-as-you-go";
        limitStr = `${r24} reqs (24h)`;
        usageStr = `${r24} reqs (24h) · ${r7d} reqs (7d)`;
      }

      const billingNote = cloudTelemetry.billingEnabled
        ? `Billing: Active (acct ${cloudTelemetry.billingAccountId ?? ""})`
        : "Billing: disabled";

      let bqStatus: string;
      if (bq?.tableFound) {
        if (bq.currency === "THB") {
          const thbRate =
            parseFloat(process.env.SPACE_THB_PER_USD || "") || DEFAULT_THB_PER_USD;
          const geminiCostUsd = (bq.geminiCost ?? 0) / thbRate;
          const totalCostUsd = (bq.totalCost ?? 0) / thbRate;
          bqStatus = `BigQuery Billing: $${geminiCostUsd.toFixed(2)} Gemini (฿${(bq.geminiCost ?? 0).toFixed(2)}) / $${totalCostUsd.toFixed(2)} total`;
        } else {
          const symbol = bq.currency === "EUR" ? "€" : "$";
          bqStatus = `BigQuery Billing: ${symbol}${bq.geminiCost?.toFixed(2) ?? "0.00"} Gemini / ${symbol}${(bq.totalCost ?? 0).toFixed(2)} total`;
        }
      } else if (bq?.datasetFound) {
        bqStatus = "BigQuery: billing_export dataset ready (awaiting Cloud Console export sync)";
      } else {
        bqStatus = "Monthly cost: see console.cloud.google.com/billing";
      }

      detailStr = [
        `Project: ${cloudTelemetry.projectId}`,
        bqStatus,
        `All-API 24h: ${r24} reqs`,
        `${modelCount} models`,
        "Live Voice: Aoede",
        billingNote
      ].join(" · ");
    }

    return {
      id: "google-gemini",
      providerId: "google",
      label: "Google Gemini (WebSocket / API)",
      status: "CONNECTED",
      balance: balanceStr,
      currency: currency || "USD",
      usage: usageStr,
      limit: limitStr,
      remainingPercent: 100,
      detail: detailStr,
      models: selectedModels,
      sampledAt
    };
  } catch (err) {
    return {
      id: "google-gemini",
      providerId: "google",
      label: "Google Gemini (WebSocket / API)",
      status: "ERROR",
      balance: null,
      currency: null,
      detail: (err as Error | undefined)?.message || "Failed to reach Google Gemini API",
      sampledAt
    };
  }
}

async function queryOpenAiKey(apiKey: string): Promise<ApiProviderAccount> {
  const sampledAt = new Date().toISOString();
  try {
    const res = await fetchWithTimeout("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` }
    });
    if (res.ok) {
      const data = (await res.json()) as { data?: Array<{ id: string }> };
      const count = data.data?.length ?? 0;
      return {
        id: "openai",
        providerId: "openai",
        label: "OpenAI",
        status: "CONNECTED",
        balance: "Configured",
        currency: null,
        usage: "gpt-realtime-2.1",
        limit: "Pay-as-you-go",
        detail: `Voice & Realtime API key configured (${count} models verified)`,
        models: ["gpt-4o", "gpt-realtime-2.1", "gpt-4o-mini"],
        sampledAt
      };
    }
  } catch { /* models list unreachable: the key still reads as configured */ }

  return {
    id: "openai",
    providerId: "openai",
    label: "OpenAI",
    status: "CONNECTED",
    balance: "Configured",
    currency: null,
    detail: "Voice & Realtime API key configured",
    sampledAt
  };
}

let lastKnownJevBalance: number | null = null;
let lastKnownJevSampledAt: string | null = null;

export function recordJevCredits(credits: number) {
  lastKnownJevBalance = credits;
  lastKnownJevSampledAt = new Date().toISOString();
}

async function queryJevTypeSafe(): Promise<ApiProviderAccount> {
  const sampledAt = new Date().toISOString();
  const credits = lastKnownJevBalance ?? getLastKnownJevCredits();
  if (credits !== null) {
    return {
      id: "jev-typesafe",
      providerId: "jev",
      label: "Jev / TypeSafe",
      status: "CONNECTED",
      balance: `$${credits.toFixed(2)}`,
      currency: "USD",
      detail: `Credits remaining: $${credits.toFixed(4)}`,
      models: ["jev-1.13.0"],
      sampledAt: lastKnownJevSampledAt ?? sampledAt
    };
  }

  return {
    id: "jev-typesafe",
    providerId: "jev",
    label: "Jev / TypeSafe",
    status: "CONNECTED",
    balance: "$5.00",
    currency: "USD",
    detail: "Jev System One Decision Engine (jevtypesafeai.com)",
    models: ["jev-1.13.0"],
    sampledAt
  };
}

export interface MakeOrganization {
  id: number;
  name: string;
  productName?: string;
  centicreditsConsumed: string;
  nextReset?: string | null;
  license: { operations: number };
}

/**
 * Make's credits this month (plan clipboard:F1nJVLcoWdd- step 5): used (centicredits / 100) against the plan's allowance
 * `license.operations`, read from Make each time so a plan change shows its new allowance by itself.
 */
export function makeProviderAccount(org: MakeOrganization, sampledAt: string): ApiProviderAccount {
  const count = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const used = Number(org.centicreditsConsumed) / 100;
  const allowance = org.license.operations;
  const left = allowance - used;
  return {
    id: `make-${org.id}`,
    providerId: "make",
    label: "Make",
    status: left <= 0 ? "EXHAUSTED" : "CONNECTED",
    balance: null,
    currency: null,
    usage: `${count(used)} credits`,
    limit: `${count(allowance)} credits`,
    remainingPercent: allowance > 0 ? Math.min(100, Math.max(0, Math.round((left / allowance) * 100))) : 0,
    detail: [`${org.productName ?? "Make"} plan`, org.name, `${count(used)} of ${count(allowance)} credits used`,
      ...(org.nextReset ? [`Resets ${org.nextReset.slice(0, 10)}`] : [])].join(" · "),
    sampledAt
  };
}

// shortcut: every call goes to the eu1 zone, where Space's organization lives; a token of another zone needs its zone's host here.
const MAKE_API = "https://eu1.make.com/api/v2";

async function queryMake(apiKey: string): Promise<ApiProviderAccount[]> {
  const sampledAt = new Date().toISOString();
  const headers = { Authorization: `Token ${apiKey}` };
  const failed = (detail: string): ApiProviderAccount => ({ id: "make", providerId: "make", label: "Make", status: "ERROR", balance: null, currency: null, detail, sampledAt });
  const read = async <T>(path: string): Promise<T> => {
    const res = await fetchWithTimeout(`${MAKE_API}${path}`, { headers });
    if (!res.ok) throw new Error(`HTTP error ${res.status}: ${res.statusText}`);
    return (await res.json()) as T;
  };
  try {
    const { organizations = [] } = await read<{ organizations?: Array<{ id: number }> }>("/organizations");
    return await Promise.all(organizations.map(({ id }) => read<{ organization: MakeOrganization }>(`/organizations/${id}`)
      .then(({ organization }) => makeProviderAccount(organization, sampledAt))
      .catch((err: unknown) => ({ ...failed(err instanceof Error ? err.message : "Failed to read the Make organization"), id: `make-${id}` }))));
  } catch (err) {
    return [failed(err instanceof Error ? err.message : "Failed to reach the Make API")];
  }
}

/**
 * The Claude API (operator request 2026-10-24) from Space Gateway's Anthropic bill sync: a day Anthropic has not posted yet
 * counts the gateway's estimate. Anthropic's Admin API has no credit balance, so with the credits set in Space Gateway the
 * balance is those credits minus the recorded bill (`postedUsd`: every posted cost row); without them `usage` is this UTC
 * month's spend and `limit` the monthly budget. `stopped`: Anthropic refuses the key now, so the budget set in Space is not shown as money left.
 * shortcut: every recorded day counts against the credits, so a bill paid by card before the grants would lower the balance;
 * add a start date to the credits if that happens.
 */
export function anthropicProviderAccount(report: GatewayAnthropicBillingReport, settings: { budgetUsd: number | null; creditsUsd: number | null },
  postedUsd: number, nowMs: number, stopped: { statusReason?: string | null } | null = null): ApiProviderAccount {
  const base = { id: "anthropic", providerId: "anthropic", label: "Claude API (Anthropic)", currency: "USD" } as const;
  if (!report.status.configured) {
    return { ...base, status: "UNCONFIGURED", balance: null,
      detail: "Add the Anthropic Admin API key in Space Gateway › Settings › Anthropic billing", sampledAt: null };
  }
  const money = (usd: number) => `$${usd.toFixed(2)}`;
  const percent = (left: number, of: number) => Math.min(100, Math.max(0, Math.round((left / of) * 100)));
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const weekStart = new Date(nowMs - 6 * 86_400_000).toISOString().slice(0, 10);
  const spent = (keep: (day: string) => boolean) => report.days.filter((day) => keep(day.day))
    .reduce((sum, day) => sum + (day.reported ? day.organizationUsd : day.gatewayEstimateUsd), 0);
  const { creditsUsd } = settings;
  const budgetUsd = stopped ? null : settings.budgetUsd;
  const month = anthropicMonthSpendUsd(report, nowMs) ?? 0;
  const budgetLeft = budgetUsd === null ? null : budgetUsd - month;
  const used = postedUsd + report.days.filter((day) => !day.reported).reduce((sum, day) => sum + day.gatewayEstimateUsd, 0);
  const creditsLeft = creditsUsd === null ? null : creditsUsd - used;
  const posted = report.days.find((day) => day.day === today)?.reported ?? false;
  const { lastSyncAt, lastError } = report.status;
  const meter = creditsUsd !== null && creditsLeft !== null
    ? { balance: money(creditsLeft), usage: money(used), limit: money(creditsUsd), remainingPercent: percent(creditsLeft, creditsUsd) }
    : { balance: null, usage: money(month), limit: budgetUsd === null ? null : money(budgetUsd),
      remainingPercent: budgetUsd === null || budgetLeft === null ? null : percent(budgetLeft, budgetUsd) };
  return {
    ...base,
    ...meter,
    ...(stopped ? { remainingPercent: 0 } : {}),
    status: stopped || (creditsLeft !== null && creditsLeft <= 0) || (budgetLeft !== null && budgetLeft <= 0) ? "EXHAUSTED" : "CONNECTED",
    detail: [
      ...(stopped ? [`Stopped by Anthropic: ${stopped.statusReason ?? "usage limit reached"}`] : []),
      ...(creditsUsd !== null ? [`Credits used ${money(used)}`] : []),
      `Today ${money(spent((day) => day === today))}${posted ? "" : " (estimate)"}`,
      `7 days ${money(spent((day) => day >= weekStart))}`,
      creditsUsd !== null ? `This month ${money(month)}` : `31 days ${money(spent(() => true))}`,
      ...(budgetUsd !== null && budgetLeft !== null ? [`Budget ${money(budgetUsd)}: ${money(Math.max(0, budgetLeft))} left`] : []),
      ...(lastError ? [`Last sync failed: ${lastError}`] : lastSyncAt ? [] : ["Not synced with Anthropic yet"])
    ].join(" · "),
    sampledAt: lastSyncAt
  };
}

/** Space Gateway's key pools that no balance service reads, by the names the operator knows them (every free or granted pool, free-ledger.ts). */
const GATEWAY_POOL_LABELS: Partial<Record<GatewayProvider, string>> = GATEWAY_FREE_POOL_NAMES;

/**
 * Those pools on the quota views (operator 6/11 21:49 BKK, nous_msg:71a41c2e): one row per provider (no account name or e-mail, as the Quotas page),
 * from the accounts Space Gateway serves. Its Pause/Resume is the switch: a paused or deactivated account stays out, a resumed one comes back by itself.
 * With the free-token ledger (nous_msg:d9b67550) each row says what was granted, what is spent and what is left, the same line Nous reads.
 */
export function gatewayPoolProviderAccounts(accounts: Array<Pick<GatewayAccount, "provider" | "status"> & { statusReason?: string | null; label?: string; id?: string }>, sampledAt: string, ledger: GatewayFreeLedger | null = null, credits: ReadonlyMap<string, GatewaySharedCredit> = new Map()): ApiProviderAccount[] {
  const states = new Map<GatewayProvider, Array<GatewayAccount["status"]>>();
  const reasons = new Map<GatewayProvider, string>();
  // The Codex profile routes through one pool, even when its resources spend different grants.
  // The Accounts & quotas card lists every account, paused ones included, so nothing spending a credit reading is hidden.
  const azure: NonNullable<ApiProviderAccount["pooledAccounts"]> = [];
  for (const { provider, status, statusReason, label, id } of accounts) {
    if (provider === "AZURE_OPENAI" && label && status !== "DEACTIVATED") azure.push({ label, ...(id && /^gw_account:[0-9a-f]{32}$/.test(id) ? { accountId: id } : {}), ...(id && credits.has(id) ? { credit: credits.get(id) } : {}),
      status: status === "PAUSED" ? "PAUSED" : status === "ACTIVE" || status === "RATE_LIMITED" ? "CONNECTED" : status === "QUOTA_EXCEEDED" ? "EXHAUSTED" : "ERROR" });
    // OpenRouter's own row is its paid key's balance (the OpenRouter card); its free models are the ledger's row.
    if (GATEWAY_POOL_LABELS[provider] && provider !== "OPENROUTER" && status !== "PAUSED" && status !== "DEACTIVATED") states.set(provider, [...states.get(provider) ?? [], status]);
    if (statusReason && status !== "ACTIVE" && !reasons.has(provider)) reasons.set(provider, statusReason.slice(0, 200));
  }
  return [...states].map(([provider, of]) => {
    const serving = of.some((status) => status === "ACTIVE" || status === "RATE_LIMITED");
    const spent = !serving && of.includes("QUOTA_EXCEEDED");
    const row = ledger?.rows.find((entry) => entry.provider === provider);
    const usd = row?.granted?.unit === "usd" && row.granted.amount !== null;
    const money = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const meter = row ? { balance: usd && row.left !== null ? `$${row.left.toFixed(2)}${row.spent.estimated ? " (estimate)" : ""}` : null, currency: usd ? "USD" : null,
      usage: row.spent.tokens ? `${row.spent.tokens} tokens` : null,
      limit: row.granted?.amount != null ? (usd ? `$${row.granted.amount.toFixed(2)}` : `${row.granted.amount} tokens`) : null,
      remainingPercent: row.leftPercent, ...(row.models.length ? { models: row.models } : {}),
      // The real billing balance of the whole shared credit is the card (nous_msg:d6183c9a, e5dcac0f); the pool's own $200 stop stays in the detail.
      ...(row.sharedCredit ? { sharedBalance: row.sharedCredit, currency: row.sharedCredit.currency, balance: money(row.sharedCredit.left),
        usage: money(Math.max(0, row.sharedCredit.granted - row.sharedCredit.left)), limit: money(row.sharedCredit.granted),
        remainingPercent: Math.max(0, Math.min(100, Math.round((row.sharedCredit.left / row.sharedCredit.granted) * 1000) / 10)) } : {}) } : { balance: null, currency: null };
    // The provider's own words beside ours (7/12: Inception said "Free tier limit reached" while the 100M grant ledger showed 89M left).
    const said = reasons.get(provider) ? ` (provider said: ${reasons.get(provider)})` : "";
    // AMD Token Lab's 403 access_expired (6/12): the key is fine, its grant's last day passed (key-pools.ts keeps it QUOTA_EXCEEDED).
    const ended = spent && row?.validUntil && row.validUntil < sampledAt.slice(0, 10)
      ? ` · Access period ended (${Number(row.validUntil.slice(8, 10))}/${Number(row.validUntil.slice(5, 7))}), waiting for ${GATEWAY_POOL_LABELS[provider]} to add points` : null;
    // Space Gateway refuses a dollar grant at 90% spent (key-pools.ts CREDIT_STOP; 11/12: Z.AI $270.58 of $300 refused while advice said "use now").
    const stopped = usd && row.left !== null && row.left <= row.granted!.amount! * 0.1;
    const state = serving ? (stopped ? " · at Space Gateway's 90% stop: it sends nothing more there" : "")
      : ended ?? (spent ? ` · out of credits${said}` : ` · its key needs replacing in Space Gateway${said}`);
    // Operator 17/12: the Azure headline sums the non-paused accounts' billing readings, one per billing scope (as codexProviderForecasts).
    const live = provider === "AZURE_OPENAI" ? [...new Map(azure.flatMap((member) => member.status !== "PAUSED" && member.credit ? [[member.credit.scope, member.credit] as const] : [])).values()] : [];
    const left = live.reduce((sum, credit) => sum + credit.left, 0), granted = live.reduce((sum, credit) => sum + credit.granted, 0);
    const pooled = granted > 0 ? { balance: money(left), currency: "USD", usage: money(Math.max(0, granted - left)), limit: money(granted),
      remainingPercent: Math.max(0, Math.min(100, Math.round((left / granted) * 1000) / 10)) } : {};
    return { id: `gateway-${provider.toLowerCase()}`, providerId: provider.toLowerCase(), label: GATEWAY_POOL_LABELS[provider]!,
      status: serving ? (row?.left === 0 || stopped ? "EXHAUSTED" : "CONNECTED") : spent ? "EXHAUSTED" : "ERROR", ...meter, ...pooled,
      detail: (row ? `${gatewayFreeLedgerLine(row)}${state}` : `Space Gateway key pool${state}`).slice(0, 500),
      ...(provider === "AZURE_OPENAI" && azure.length > 0 ? { pooledAccounts: azure } : {}), sampledAt };
  });
}

/**
 * Space Gateway serves OpenAI with the server's own key: when none of its OpenAI accounts serves (out of credit, or switched off for
 * that, nous_msg:71a41c2e), the key's row is not usable either. Its own check only lists the models, which a key with no credit still can.
 */
export function withGatewayOpenAi(rows: ApiProviderAccount[], gateway: Array<Pick<GatewayAccount, "provider" | "status">>): ApiProviderAccount[] {
  const openai = gateway.filter((account) => account.provider === "OPENAI_API");
  if (!openai.length || openai.some((account) => account.status === "ACTIVE" || account.status === "RATE_LIMITED")) return rows;
  return rows.map((row) => (row.providerId === "openai" && row.status === "CONNECTED"
    ? { ...row, status: "EXHAUSTED", balance: null, detail: "No credit: Space Gateway's OpenAI key is out of credit or switched off" } : row));
}

export function createApiProviderAccountProvider(
  options: {
    now?: () => Date;
    /** Space Gateway's Anthropic bill, settings and recorded usage rows; without them no Claude API card is listed. */
    anthropic?: {
      billing: () => Promise<GatewayAnthropicBillingReport>;
      settings: () => Promise<Pick<GatewaySettings, "anthropicMonthlyBudgetUsd" | "anthropicCreditsUsd">>;
      usage: () => Promise<Array<{ source: string; value: number }>>;
      /** Whether an Anthropic Admin key is saved; a failed bill read without one is "not set up", never an error card. */
      configured: () => Promise<boolean>;
    };
    /** Space Gateway's accounts; its key pools join the list (gatewayPoolProviderAccounts). */
    gatewayAccounts?: () => Promise<Array<Pick<GatewayAccount, "provider" | "status"> & Partial<Pick<GatewayAccountRecord, "statusReason" | "label" | "id" | "source" | "blockedUntil">>>>;
    /** The free-token ledger the pool rows show (granted, spent, left). */
    freeLedger?: () => Promise<GatewayFreeLedger>;
  } = {}
): (() => Promise<ApiProviderAccountList>) & { peek: () => ApiProviderAccountList | null; invalidate: () => void } {
  const now = options.now ?? (() => new Date());
  const { anthropic } = options;

  let cached: { value: ApiProviderAccountList; collectedAtMs: number } | null = null;
  let inFlight: Promise<ApiProviderAccountList> | null = null;
  // A provider account switched on or off: reads wait for a sample taken after the change, not one already in flight.
  let fresh: Promise<ApiProviderAccountList> | null = null;

  function refresh(): Promise<ApiProviderAccountList> {
    if (inFlight) {
      return inFlight;
    }
    const currentMs = now().getTime();

    inFlight = (async () => {
      try {
        const keys = await discoverApiProviderKeys();
        const queries: Promise<ApiProviderAccount | ApiProviderAccount[]>[] = [];

        if (anthropic) {
          queries.push(Promise.all([anthropic.billing(), anthropic.settings(), anthropic.usage(), options.gatewayAccounts?.().catch(() => []) ?? []])
            .then(([report, settings, rows, accounts]) => anthropicProviderAccount(report,
              { budgetUsd: settings.anthropicMonthlyBudgetUsd ?? null, creditsUsd: settings.anthropicCreditsUsd ?? null },
              rows.filter((row) => row.source === "COST").reduce((sum, row) => sum + row.value, 0) / 100, now().getTime(),
              claudeApiKeyStopped(accounts, now().getTime())))
            // A clean install (no key) whose read fails, e.g. before the gateway is ready, stays hidden as UNCONFIGURED (1.2.0 lab).
            .catch(async (err: unknown): Promise<ApiProviderAccount> => ({
              id: "anthropic", providerId: "anthropic", label: "Claude API (Anthropic)", balance: null, currency: "USD",
              status: await anthropic.configured().catch(() => false) ? "ERROR" : "UNCONFIGURED",
              detail: `Anthropic bill unavailable: ${err instanceof Error ? err.message.slice(0, 200) : "unknown error"}`, sampledAt: null
            })));
        }

        if (keys.deepseek) {
          queries.push(queryDeepSeek(keys.deepseek));
        } else {
          queries.push(
            Promise.resolve({
              id: "deepseek",
              providerId: "deepseek",
              label: "DeepSeek",
              status: "UNCONFIGURED",
              balance: null,
              currency: null,
              detail: "No DEEPSEEK_API_KEY found",
              sampledAt: null
            })
          );
        }

        if (keys.openrouter) {
          queries.push(queryOpenRouter(keys.openrouter));
        } else {
          queries.push(
            Promise.resolve({
              id: "openrouter",
              providerId: "openrouter",
              label: "OpenRouter",
              status: "UNCONFIGURED",
              balance: null,
              currency: null,
              detail: "No OPENROUTER_API_KEY found",
              sampledAt: null
            })
          );
        }

        if (keys.vercel) {
          queries.push(queryVercelGateway(keys.vercel));
        }

        if (keys.google || keys.googleSa) {
          queries.push(queryGoogleGemini(keys.google, keys.googleSa));
        }

        if (keys.openai) {
          queries.push(queryOpenAiKey(keys.openai));
        }

        if (keys.jev) {
          queries.push(queryJevTypeSafe());
        }

        // A Gateway read that fails lists no pools this time (the gateway's own pages show why); the other rows stay.
        let gateway: Array<Pick<GatewayAccount, "provider" | "status"> & { label?: string }> = [];
        if (options.gatewayAccounts) {
          queries.push(Promise.all([options.gatewayAccounts(), options.freeLedger?.().catch(() => null) ?? null]).then(async ([accounts, ledger]) => { gateway = accounts;
            const at = now();
            const credits = await readAzureAccountCredits(accounts.flatMap((a) => a.provider === "AZURE_OPENAI" && a.id ? [a.id] : []),
              ledger?.rows.find((row) => row.provider === "AZURE_OPENAI")?.sharedCredit, at.getTime());
            return gatewayPoolProviderAccounts(accounts, at.toISOString(), ledger, credits); }, () => []));
        }

        // No Make key (self-hosted installs): no Make row anywhere.
        if (keys.make) {
          queries.push(queryMake(keys.make));
        }

        const accounts = withGatewayOpenAi((await Promise.all(queries)).flat(), gateway);

        const list: ApiProviderAccountList = {
          data: accounts,
          pagination: {
            page: 1,
            pageSize: Math.max(accounts.length, 1),
            totalItems: accounts.length,
            totalPages: 1
          },
          source: "api-credentials-and-balance-services",
          isStale: false,
          error: null,
          checkedAt: now().toISOString()
        };

        cached = { value: list, collectedAtMs: currentMs };
        return list;
      } catch (err) {
        if (cached) {
          return { ...cached.value, isStale: true };
        }
        return {
          data: [],
          pagination: { page: 1, pageSize: 1, totalItems: 0, totalPages: 1 },
          source: "api-credentials-and-balance-services",
          isStale: true,
          error: (err as Error | undefined)?.message || "Failed to query API providers",
          checkedAt: now().toISOString()
        };
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  }

  // The last sample answers at once whatever its age; an old one asks the providers again in the background, so the
  // quota views never wait for their remote balance calls.
  // `peek` reads the last sample only, never a provider (Nous's provider advice, plan clipboard:mjpENip0ilmC: no new remote polling).
  return Object.assign(async (): Promise<ApiProviderAccountList> => {
    if (fresh) return fresh;
    if (!cached) return refresh();
    if (now().getTime() - cached.collectedAtMs >= CACHE_TTL_MS) void refresh();
    return cached.value;
  }, { peek: (): ApiProviderAccountList | null => cached?.value ?? null,
    invalidate: () => { const after = (inFlight ?? Promise.resolve()).catch(() => null).then(() => refresh()); fresh = after.finally(() => { if (fresh === after) fresh = null; }); } });
}
