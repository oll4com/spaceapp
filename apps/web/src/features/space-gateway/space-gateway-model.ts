import {
  ACCOUNT_SOON_WINDOW_MS, bestAvailability, classifyQuota, type AvailabilityState
} from "../toolbar-metrics/account-availability.js";
import { GATEWAY_VERIFY_TAIL } from "@space/contracts";
import type {
  GatewayAccount, GatewayCompressionMode, GatewayCompressionProviderId, GatewayDashboard, GatewayHealth, GatewayOutputPolicy, GatewayPool, GatewayProvider,
  GatewayRequestLogFilter, GatewayRoutingStrategy, GatewayServiceState, GatewayTrafficClass, GatewayUsageAggregate
} from "@space/contracts";

export const routingStrategyOptions: { value: GatewayRoutingStrategy; label: string; description: string }[] = [
  { value: "CAPACITY_WEIGHTED", label: "Capacity weighted", description: "Prefer accounts with the most usable quota left. Recommended for mixed pools." },
  { value: "RELATIVE_AVAILABILITY", label: "Relative availability", description: "Draw from the strongest available accounts with smoothed weighting." },
  { value: "USAGE_WEIGHTED", label: "Usage weighted", description: "Use recent observed usage to spread load." },
  { value: "ROUND_ROBIN", label: "Round robin", description: "Cycle evenly through eligible accounts, ignoring quota shape." },
  { value: "FILL_FIRST", label: "Fill first", description: "Use one account heavily before moving to the next." },
  { value: "SEQUENTIAL_DRAIN", label: "Sequential drain", description: "Drain accounts in a fixed order." },
  { value: "RESET_DRAIN", label: "Reset drain", description: "Use capacity that is about to reset first." },
  { value: "SINGLE_ACCOUNT", label: "Single account", description: "Send all traffic to one selected account." }
];

export const compressionModeOptions: { value: GatewayCompressionMode; label: string; description: string }[] = [
  { value: "OFF", label: "Off", description: "Requests are forwarded unchanged." },
  { value: "ON", label: "On", description: "Compress tool output and other new context before it reaches the provider." }
];

/** Response rules the gateway adds to an agent's system prompt (Claude Code, Codex CLI and Antigravity only). */
export const outputPolicyOptions: { value: GatewayOutputPolicy; label: string; description: string }[] = [
  { value: "OFF", label: "Off", description: "The system prompt goes upstream as the client wrote it." },
  { value: "CONCISE", label: "Concise", description: "Terse replies without ceremony; code, commands, paths and errors stay exact." },
  { value: "LEAN", label: "Lean", description: "The smallest complete change: no unrequested features, abstractions or dependencies. Measured: 15% cheaper on Claude Code, 17% on Antigravity, same quality." },
  { value: "BOTH", label: "Concise + lean", description: "Both rule sets, concise first." }
];

/** Providers whose compression and output policy can differ from the global settings. */
export const compressionProviderIds: GatewayCompressionProviderId[] = ["CLAUDE", "CODEX", "ANTIGRAVITY"];

export const trafficClassOptions: { value: GatewayTrafficClass; label: string }[] = [
  { value: "INTERACTIVE", label: "Interactive" },
  { value: "BACKGROUND", label: "Background" },
  { value: "TRANSLATION", label: "Translation" }
];

const providerLabels: Record<GatewayProvider, string> = {
  CODEX: "Codex", CLAUDE: "Claude", ANTIGRAVITY: "Antigravity", COPILOT: "Copilot", OPENAI_API: "OpenAI API",
  ANTHROPIC_API: "Anthropic API", DEEPSEEK: "DeepSeek", OPENROUTER: "OpenRouter", GOOGLE_AI: "Google AI", KIMI: "Kimi", QWEN: "Qwen",
  GROQ: "Groq", NVIDIA: "NVIDIA", CLOUDFLARE_AI: "Cloudflare Workers AI", ADAPTION: "Adaption Labs", AMD_TOKEN_LAB: "AMD Token Lab",
  INCEPTION: "Inception Labs", JINA: "Jina AI", MIXEDBREAD: "Mixedbread", AGENTROUTER: "AgentRouter", FREEAI: "Free.ai", AZURE_OPENAI: "Azure OpenAI",
  ZAI: "Z.AI", SILICONFLOW: "SiliconFlow", OVH: "OVHcloud AI Endpoints", MISTRAL: "Mistral",
  BEDROCK: "Claude on Bedrock", VERTEX: "Claude on Vertex AI", MAKE: "Make AI", LOCAL: "SpaceApp Model (local)",
  OLLAMA: "Ollama", LMSTUDIO: "LM Studio"
};

export function providerLabel(provider: string): string {
  return providerLabels[provider as GatewayProvider] ?? provider;
}

export function serviceStateLabel(state: GatewayServiceState): string {
  switch (state) {
    case "RUNNING": return "Running";
    case "DRAINING": return "Restarting";
    case "NOT_INSTALLED": return "Not running";
    default: return "Unreachable";
  }
}

export function statusTone(state: GatewayServiceState): "ok" | "warn" | "muted" {
  if (state === "RUNNING") return "ok";
  if (state === "NOT_INSTALLED") return "muted";
  return "warn";
}

export function formatTokens(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (Math.abs(value) >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString("en-US");
}

export function formatCost(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0.00";
  return value < 0.01 ? "<$0.01" : `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatPercent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(100, value)))}%`;
}

export type GatewayTimeFormatPreference = "12H" | "24H";

/** Dates in English whatever the browser locale (the UI is English only); the operator picks 12- or 24-hour time. */
export function formatDateTime(value: string | null, timeFormat: GatewayTimeFormatPreference = "24H", options: { seconds?: boolean; date?: boolean } = {}): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString("en-US", {
    ...(options.date === false ? {} : { month: "short", day: "numeric" }),
    hour: "2-digit", minute: "2-digit", ...(options.seconds ? { second: "2-digit" } : {}), hourCycle: timeFormat === "12H" ? "h12" : "h23"
  });
}

/** "3d 4h", "2h 14m", "under a minute". */
export function formatTimeLeft(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "under a minute";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${rest}m` : `${rest}m`;
}

/** Time left until a reset: "in 2h 14m", "in 3d 4h", "now". */
export function formatCountdown(resetAt: string | null, now = Date.now()): string {
  if (!resetAt) return "No reset time";
  const ms = Date.parse(resetAt) - now;
  if (!Number.isFinite(ms)) return "No reset time";
  // A provider reports the new window within minutes; an older reset time is a reading nothing has replaced (a paused account).
  if (ms <= 0) return ms > -600_000 ? "Resetting now" : "Reset since the last reading";
  return `Resets in ${formatTimeLeft(ms)}`;
}

/** How long ago: "12s ago", "5 min ago", "3 h ago", or the date. */
export function formatAgo(value: string | null, now = Date.now(), timeFormat: GatewayTimeFormatPreference = "24H"): string {
  if (!value) return "Never";
  const ms = now - Date.parse(value);
  if (!Number.isFinite(ms)) return "Unknown";
  if (ms < 60_000) return `${Math.max(0, Math.round(ms / 1000))}s ago`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min ago`;
  if (ms < 86_400_000) return `${Math.round(ms / 3_600_000)} h ago`;
  return formatDateTime(value, timeFormat);
}

export function formatMs(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return value >= 10_000 ? `${(value / 1000).toFixed(1)} s` : value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

/** Precise cost for small amounts (four decimals under one dollar). */
export function formatCostPrecise(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value <= 0) return "$0.00";
  return value < 1 ? `$${value.toFixed(4)}` : formatCost(value);
}

/** The API value of some requests: a dash, not $0.00, when none of them has a known price. */
export const formatRequestsCost = (costUsd: number, requests: number, format = formatCost): string => (requests > 0 && costUsd <= 0 ? "—" : format(costUsd));

/** Plus-equivalent credits ("12.4"). */
export function formatCredits(value: number): string {
  return value >= 100 ? Math.round(value).toLocaleString("en-US") : value.toFixed(1).replace(/\.0$/, "");
}

const statusLabels: Record<string, string> = {
  ACTIVE: "Active", RATE_LIMITED: "Rate limited", QUOTA_EXCEEDED: "Quota used up", PAUSED: "Paused", REAUTH_REQUIRED: "Sign in again", DEACTIVATED: "Deactivated", VERIFY_REQUIRED: "Verify needed"
};
// 17/12: Google refuses an Active account until it is verified (gateway verifyReason); its chip says so, not "Active".
export const chipStatus = (account: { status: string; statusReason?: string | null }) =>
  account.status === "ACTIVE" && account.statusReason?.endsWith(GATEWAY_VERIFY_TAIL) ? "VERIFY_REQUIRED" : account.status;
export function accountStatusLabel(status: string): string { return statusLabels[status] ?? status; }
export function accountStatusTone(status: string): "ok" | "warn" | "muted" { return status === "ACTIVE" ? "ok" : status === "PAUSED" ? "muted" : "warn"; }

const planLabels: Record<string, string> = { plus: "Plus", pro: "Pro", prolite: "Pro Lite", free: "Free", team: "Team", business: "Business", api: "API key",
  enterprise: "Enterprise", edu: "Edu", max5x: "Max 5x", max20x: "Max 20x" };
export function planLabel(planType: string | null): string {
  if (!planType) return "Unknown plan";
  return planLabels[planType.toLowerCase()] ?? planType.replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function accountName(account: { alias: string | null; label: string }): string { return account.alias ?? account.label; }

/** Hides the addresses in a name (many accounts are named after their e-mail); its first two letters and the last one still tell them apart. */
export function maskEmails(text: string): string {
  // format: e-mail address (RFC 5322 addr-spec, simplified)
  return text.replace(/([^\s@]{1,2})(?:[^\s@]*([^\s@]))?@[^\s@]+/g, "$1•••$2@•••");
}

/** False for an account whose provider reports no 5-hour or weekly limit (API keys, free pools). */
export const reportsLimits = (account: GatewayAccount): boolean =>
  [account, ...(account.quotaGroups ?? [])].some((group) => group.primaryWindow.usedPercent !== null || group.secondaryWindow.usedPercent !== null);

/**
 * An account's availability in the vocabulary of Resources › Accounts & quotas: available, back soon, exhausted
 * (weekly window used up) or offline (paused, deactivated, signing in again). An account without a limit reading
 * serves requests, so it is available. A gateway
 * block (rate limited, quota used up) counts even when the last sample still shows room, until its window resets.
 */
export function gatewayAccountAvailability(account: GatewayAccount, clock: number): AvailabilityState {
  if (account.status === "PAUSED" || account.status === "DEACTIVATED" || account.status === "REAUTH_REQUIRED") return { state: "offline", backAt: null };
  const lapsed = (resetAt: string | null) => resetAt !== null && Date.parse(resetAt) <= clock;
  const window = (item: { usedPercent: number | null; resetAt: string | null }) => lapsed(item.resetAt)
    ? { remaining: 100, resetAt: null }
    : { remaining: item.usedPercent === null ? null : Math.max(0, 100 - item.usedPercent), resetAt: item.resetAt };
  const groups = account.quotaGroups && account.quotaGroups.length > 0 ? account.quotaGroups : [account];
  const best = bestAvailability(groups.map((group) => {
    const primary = window(group.primaryWindow);
    const secondary = window(group.secondaryWindow);
    return classifyQuota({ fiveHourRemainingPercent: primary.remaining, fiveHourResetAt: primary.resetAt, weeklyRemainingPercent: secondary.remaining, weeklyResetAt: secondary.resetAt }, clock);
  }));
  if ((account.status === "RATE_LIMITED" || account.status === "QUOTA_EXCEEDED") && (best.state === "available" || best.state === "unknown")) {
    const backAt = [account.primaryWindow.resetAt, account.secondaryWindow.resetAt].find((resetAt) => resetAt !== null && !lapsed(resetAt)) ?? null;
    return { state: account.status === "QUOTA_EXCEEDED" && backAt !== null && Date.parse(backAt) - clock > ACCOUNT_SOON_WINDOW_MS ? "exhausted" : "soon", backAt };
  }
  return best.state === "unknown" ? { state: "available", backAt: null } : best;
}

export interface GatewayProviderRow {
  provider: string; accounts: number; ready: number;
  /** When no account is ready: the first one's return, if known. */
  backAt: string | null;
  usage: GatewayUsageAggregate | null; pool: GatewayPool | null;
}

/** One row per provider that has accounts or had traffic, busiest first. */
export function gatewayProviderRows(dashboard: GatewayDashboard, accounts: GatewayAccount[], clock: number): GatewayProviderRow[] {
  const names = new Set<string>([...dashboard.providers.map((row) => row.key), ...accounts.map((account) => account.provider)]);
  return [...names].map((provider) => {
    const own = accounts.filter((account) => account.provider === provider);
    const states = own.map((account) => gatewayAccountAvailability(account, clock));
    return {
      provider, accounts: own.length, ready: states.filter((state) => state.state === "available").length,
      backAt: states.flatMap((state) => (state.backAt ? [state.backAt] : [])).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null,
      usage: dashboard.providers.find((row) => row.key === provider) ?? null, pool: dashboard.pools.find((pool) => pool.provider === provider) ?? null
    };
  }).sort((a, b) => (b.usage?.requests ?? 0) - (a.usage?.requests ?? 0) || b.accounts - a.accounts);
}

export interface GatewayAttention {
  key: string; tone: "critical" | "warning"; title: string; detail: string;
  action: { label: string; accountId: string } | { label: string; logs: GatewayRequestLogFilter } | null;
}

/** What the operator should look at now, most urgent first; empty when the gateway needs nothing. */
export function gatewayAttention(input: { dashboard: GatewayDashboard; accounts: GatewayAccount[]; health: GatewayHealth | null; clock: number }): GatewayAttention[] {
  const { dashboard, accounts, health, clock } = input;
  const items: GatewayAttention[] = [];
  for (const account of accounts) {
    const status = chipStatus(account);
    if (status !== "REAUTH_REQUIRED" && status !== "VERIFY_REQUIRED" && status !== "DEACTIVATED") continue;
    items.push({ key: account.id, tone: "critical", title: `${providerLabel(account.provider)}: ${accountName(account)}`,
      detail: status === "REAUTH_REQUIRED" ? "The provider rejected this account's sign-in or key." : status === "VERIFY_REQUIRED" ? "Google wants this account verified before it answers." : "The provider deactivated this account.",
      action: { label: status === "REAUTH_REQUIRED" ? "Sign in again" : status === "VERIFY_REQUIRED" ? "Verify" : "Open account", accountId: account.id } });
  }
  for (const signal of health?.signals ?? []) {
    if (signal.status === "DEGRADED" || signal.status === "UNAVAILABLE") {
      items.push({ key: signal.key, tone: signal.status === "UNAVAILABLE" ? "critical" : "warning", title: `${signal.label} is ${signal.status === "UNAVAILABLE" ? "unavailable" : "slow"}`, detail: signal.detail, action: null });
    }
  }
  const rows = gatewayProviderRows(dashboard, accounts, clock);
  // Limited accounts come back on their own; paused and signed-out ones are the operator's choice or listed above.
  const full = rows.filter((row) => row.ready === 0 && accounts.some((account) => account.provider === row.provider && gatewayAccountAvailability(account, clock).state !== "offline"));
  for (const { provider, usage } of rows.filter((row) => !full.includes(row))) {
    if (usage && usage.errors > 0 && usage.errors + usage.rateLimited === usage.requests) {
      items.push({ key: `failed:${provider}`, tone: "critical", title: `${providerLabel(provider)} answered nothing`,
        detail: `None of its ${usage.requests.toLocaleString("en-US")} requests in this period succeeded.`, action: { label: "See requests", logs: { providers: [provider as GatewayProvider] } } });
    }
  }
  if (full.length > 0) {
    items.push({ key: "full", tone: "warning", title: full.length === 1 ? `${providerLabel(full[0]!.provider)} is at its limit` : `${full.length} providers are at their limit`,
      detail: full.map((row) => `${full.length === 1 ? "" : `${providerLabel(row.provider)} · `}${row.backAt ? formatCountdown(row.backAt, clock) : "no reset time reported"}`).join("; "), action: null });
  }
  return items;
}
