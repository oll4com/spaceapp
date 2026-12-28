import type { AntigravityUsageAccountList, ApiProviderAccountList, ClaudeUsageAccountList, CodexUsageAccountList, GatewayAccount } from "@space/contracts";
import type { MemoryProblem } from "./memory-health.js";

/** The accounts of the Quotas page, from the same cached readers; `enabled` is the CLI runtime switch. */
export interface QuotaHealthDeps {
  api(): Promise<ApiProviderAccountList>;
  codex(): Promise<CodexUsageAccountList>;
  claude(): Promise<ClaudeUsageAccountList>;
  antigravity(): Promise<AntigravityUsageAccountList>;
  gatewayAccounts(): Promise<GatewayAccount[]>;
  enabled(runtimeId: string): Promise<boolean>;
}

// Like Sentry's read: the providers answer from outside Space, so nothing can push their failure here.
export const QUOTA_HEALTH_READ_MS = 5 * 60_000;
const SUBSCRIPTION_RUNTIMES: Partial<Record<GatewayAccount["provider"], string>> = { CODEX: "cli:codex", CLAUDE: "cli:claude", ANTIGRAVITY: "cli:gemini" };

/** Accounts whose quota did not come back. A state someone chose (paused, not configured) or a spent quota is an answer, not a failure. */
async function readQuotaProblems(deps: QuotaHealthDeps): Promise<MemoryProblem[]> {
  const problems: MemoryProblem[] = [];
  const add = (key: string, name: string, body: string) => problems.push({ key, title: `Quotas: no data from ${name}`, body });
  const list = async <T extends { error: string | null; isStale: boolean }>(key: string, name: string, runtimeId: string | null, read: () => Promise<T>, rows: (answer: T) => void) => {
    if (runtimeId && !await deps.enabled(runtimeId)) return;
    try {
      const answer = await read();
      if (answer.error || answer.isStale) add(key, `${name} accounts`, answer.error ?? "The last read failed; the page shows older figures.");
      else rows(answer);
    } catch (error) { add(key, `${name} accounts`, error instanceof Error ? error.message : String(error)); }
  };
  // The API key pools' own sign-in failures come with their rows of the API list.
  const signIns = async () => {
    try {
      for (const account of await deps.gatewayAccounts()) {
        const runtimeId = SUBSCRIPTION_RUNTIMES[account.provider];
        if (account.status !== "REAUTH_REQUIRED" || !runtimeId || !await deps.enabled(runtimeId)) continue;
        add(`gateway:${account.id}`, account.alias ?? account.label, `Space Gateway needs a new sign-in for this ${account.provider} account. ${account.statusReason ?? ""}`.trim());
      }
    } catch (error) { add("gateway", "Space Gateway accounts", error instanceof Error ? error.message : String(error)); }
  };
  await Promise.all([
    list("api", "API provider", null, deps.api, ({ data }) => {
      for (const row of data) {
        if (row.status === "ERROR") { add(`api:${row.id}`, row.label, row.detail ?? "The provider did not answer."); continue; }
        for (const [index, member] of (row.pooledAccounts ?? []).entries()) {
          const key = `api:${row.id}:${member.accountId ?? index}`;
          if (member.status === "ERROR") add(key, `${row.label} · ${member.label}`, "Space Gateway cannot use this account.");
          else if (!member.credit || member.credit.stale) add(key, `${row.label} · ${member.label}`, "Its credit balance could not be read, so the total is incomplete or old.");
        }
      }
    }),
    list("codex", "Codex", "cli:codex", deps.codex, ({ data }) => {
      for (const row of data) if (row.weeklyRemainingPercent == null) add(`codex:${row.id}`, `Codex · ${row.label}`, "The account has no weekly figure.");
    }),
    list("claude", "Claude", "cli:claude", deps.claude, ({ data }) => {
      for (const row of data) {
        if (row.status === "ERROR" || row.status === "EXPIRED") add(`claude:${row.id}`, `Claude · ${row.label}`, row.status === "EXPIRED" ? "Its sign-in expired." : "Its usage could not be read.");
        else if (row.status === "API_KEY" && row.apiKeyVerified === false) add(`claude:${row.id}`, `Claude · ${row.label}`, "Anthropic refused its API key.");
      }
    }),
    list("antigravity", "Antigravity", "cli:gemini", deps.antigravity, ({ data }) => {
      for (const row of data) if (row.status === "ERROR" || row.status === "EXPIRED") {
        add(`antigravity:${row.id}`, `Antigravity · ${row.label}`, row.status === "EXPIRED" ? "Its sign-in expired." : "Its usage could not be read.");
      }
    }),
    signIns()
  ]);
  return problems;
}

/**
 * Quota data health for the Monitoring Copilot watch (operator 23/12: an API or account that gives no data must reach it by itself).
 * Null until two reads in a row agree: one slow answer is no failure, and after a restart an open card must not close on a guess.
 */
export function createQuotaHealth(deps: QuotaHealthDeps, now: () => number = Date.now): () => Promise<MemoryProblem[] | null> {
  let readAt = -Infinity;
  let previous: Set<string> | null = null;
  let confirmed: MemoryProblem[] | null = null;
  return async () => {
    if (now() - readAt < QUOTA_HEALTH_READ_MS) return confirmed;
    readAt = now();
    const problems = await readQuotaProblems(deps);
    if (previous) { const seen = previous; confirmed = problems.filter((problem) => seen.has(problem.key)); }
    previous = new Set(problems.map((problem) => problem.key));
    return confirmed;
  };
}
