import type { AntigravityUsageAccountList, ClaudeUsageAccountList, CodexEnvironment, CodexUsageAccountList } from "@space/contracts";
import { computeQuotaAggregates, type QuotaBreakdownItem } from "../desktop-widgets/quota-aggregates.js";
import { formatAppTime } from "../date-time-settings/date-time-settings.js";

export interface QuotaPoolSource {
  accounts: CodexUsageAccountList | null;
  antigravityAccounts: AntigravityUsageAccountList | null;
  claudeAccounts: ClaudeUsageAccountList | null;
  environment: CodexEnvironment | null;
  clock: number;
}

/** Every subscription provider this installation has an account of and has not switched off (plan clipboard:sJpyQIBFGszW). API budgets are never here (operator 3/11). */
export function quotaPools({ accounts: codex, antigravityAccounts, claudeAccounts, environment, clock }: QuotaPoolSource) {
  const aggregates = computeQuotaAggregates(codex, antigravityAccounts, null, claudeAccounts);
  const lb = environment?.lbUsage;
  const at = (iso: number) => formatAppTime(iso, { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const nextReset = (items: QuotaBreakdownItem[], key: "fiveHourResetAt" | "weeklyResetAt") => {
    const next = Math.min(...items.map((item) => Date.parse(item[key] ?? "")).filter((t) => t > clock));
    return Number.isFinite(next) ? ` (resets ${at(next)})` : "";
  };
  return [
    { tag: "CLAUDE", label: "Claude Max", metric: aggregates.claudeMax, list: claudeAccounts, off: false, fallback: null },
    { tag: "CODEX", label: "Codex", metric: aggregates.codex, list: codex, off: environment?.isCodexEnabled === false,
      fallback: lb?.activeAccountsRemainingPercent ?? lb?.allAccountsRemainingPercent ?? null },
    { tag: "AGY", label: "Antigravity", metric: aggregates.antigravityCombined, list: antigravityAccounts, off: false, fallback: null },
  ].filter(({ list, off }) => !off && Boolean(list?.data?.length)).map(({ metric, list, fallback, tag, label }) => {
    const windows = [metric.percent5h, metric.percentWeekly].filter((value) => value != null);
    const percent = metric.percent5h ?? metric.percentWeekly ?? fallback;
    const accounts = metric.accounts;
    const reason = list?.error ? `source failed: ${list.error}` : list?.isStale ? "source is stale"
      : !accounts.length ? "no accounts" : "no account reports a quota";
    const share = (value: number | null, items: QuotaBreakdownItem[], key: "fiveHourResetAt" | "weeklyResetAt") =>
      value == null ? "—" : `${Math.round(value)}%${nextReset(items, key)}`;
    const line = percent == null
      ? `${label}: No data (${reason})`
      : !windows.length
        ? `${label}: ${Math.round(percent)}% weekly (Space Gateway pool)`
        : `${label}: 5h ${share(metric.percent5h, accounts.filter((a) => a.fiveHourPercent != null), "fiveHourResetAt")} · week ${share(metric.percentWeekly, accounts.filter((a) => a.weeklyPercent != null), "weeklyResetAt")}`;
    return { tag, label, percent, window: metric.percent5h != null ? "5h" : "weekly", line, checkedAt: list?.checkedAt ?? null,
      // What can still be used: the tighter of the two windows.
      left: windows.length ? Math.min(...windows) : fallback };
  });
}

/** "Account remaining": the average over every provider that reports a quota, so one empty provider alone is not "0% left". */
export function accountRemaining(source: QuotaPoolSource) {
  const pools = quotaPools(source);
  if (!pools.length) return null;
  const known = pools.flatMap(({ left }) => left == null ? [] : [left]);
  return {
    value: known.length ? known.reduce((sum, left) => sum + left, 0) / known.length : null,
    detail: `Average of ${known.length} provider${known.length === 1 ? "" : "s"}. ${pools.map((pool) => pool.line).join(". ")}`,
    sampledAt: pools.map((pool) => pool.checkedAt ?? "").sort().at(-1) || new Date(source.clock).toISOString(),
  };
}
