import type { UiLanguage } from "@space/contracts";
import { uiText } from "../ui-language/ui-language.js";
import {
  formatAppTime,
  readDateTimeSettings,
  type DateTimeSettings,
} from "../date-time-settings/date-time-settings.js";

// One vocabulary for every provider card: usable now, usable again within a few hours,
// or blocked until the weekly window resets. Offline means the account cannot report.
export type AccountAvailability = "available" | "soon" | "exhausted" | "unknown" | "offline";
export type AccountAvailabilityFilter = "all" | "available" | "soon" | "exhausted";

export const ACCOUNT_AVAILABLE_THRESHOLD_PERCENT = 1;
// A weekly limit that resets within one 5h window is reported as "back soon".
export const ACCOUNT_SOON_WINDOW_MS = 5 * 3600_000;

export interface QuotaWindows {
  fiveHourRemainingPercent?: number | null;
  fiveHourResetAt?: string | null;
  weeklyRemainingPercent?: number | null;
  weeklyResetAt?: string | null;
  /** Reset credits that give a fresh week: the week is back as soon as the operator spends one (nous_msg:2cdc2f9a). */
  resetCredits?: number | null;
}

export interface AvailabilityState {
  state: AccountAvailability;
  // When the account becomes usable again; null when it already is or nobody knows.
  backAt: string | null;
}

const availabilityRank: Record<AccountAvailability, number> = {
  available: 0,
  soon: 1,
  exhausted: 2,
  unknown: 3,
  offline: 4,
};

function timeMs(value: string | null | undefined): number {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

export function classifyQuota(
  quota: QuotaWindows,
  clock: number,
  threshold: number = ACCOUNT_AVAILABLE_THRESHOLD_PERCENT,
): AvailabilityState {
  const fiveHour = quota.fiveHourRemainingPercent;
  const weekly = quota.weeklyRemainingPercent;
  if (fiveHour == null && weekly == null) return { state: "unknown", backAt: null };
  if (weekly != null && weekly < threshold) {
    // A reset credit at hand: "Limit reached" until the operator spends it, never "Week exhausted".
    if ((quota.resetCredits ?? 0) > 0) return { state: "soon", backAt: null };
    const backAt = quota.weeklyResetAt ?? null;
    return { state: timeMs(backAt) - clock <= ACCOUNT_SOON_WINDOW_MS ? "soon" : "exhausted", backAt };
  }
  if (fiveHour != null && fiveHour < threshold) return { state: "soon", backAt: quota.fiveHourResetAt ?? null };
  return { state: "available", backAt: null };
}

// An account with several model groups is as available as its best group.
export function bestAvailability(states: AvailabilityState[]): AvailabilityState {
  if (!states.length) return { state: "unknown", backAt: null };
  return [...states].sort((left, right) =>
    availabilityRank[left.state] - availabilityRank[right.state] || timeMs(left.backAt) - timeMs(right.backAt)
  )[0]!;
}

export function compareAvailability(
  left: { availability: AvailabilityState; capacity: number; title: string },
  right: { availability: AvailabilityState; capacity: number; title: string },
): number {
  return availabilityRank[left.availability.state] - availabilityRank[right.availability.state]
    || timeMs(left.availability.backAt) - timeMs(right.availability.backAt)
    || right.capacity - left.capacity
    || left.title.localeCompare(right.title);
}

// Remaining share of the tightest window in the roomiest group, each reset credit one more week; -1 when nothing is known.
export function quotaCapacity(quotas: QuotaWindows[]): number {
  return Math.max(-1, ...quotas.map((quota) =>
    quota.fiveHourRemainingPercent == null && quota.weeklyRemainingPercent == null
      ? -1
      : Math.min(quota.fiveHourRemainingPercent ?? 100, (quota.weeklyRemainingPercent ?? 100) + 100 * Math.max(0, quota.resetCredits ?? 0))
  ));
}

export function matchesAvailabilityFilter(state: AccountAvailability, filter: AccountAvailabilityFilter): boolean {
  return filter === "all" || state === filter;
}

function resetMoment(ms: number, settings?: DateTimeSettings, language: UiLanguage = "en"): string {
  const active = settings ?? readDateTimeSettings();
  const timeZone = active.timeZone && active.timeZone !== "system" ? active.timeZone : undefined;
  // "Fri 13 Nov": a weekly reset names its date, not only its weekday (operator 8/11).
  let weekday: string;
  try {
    weekday = new Intl.DateTimeFormat(language === "el" ? "el-GR" : "en-GB", { weekday: "short", day: "numeric", month: "short", ...(timeZone ? { timeZone } : {}) }).format(new Date(ms));
  } catch {
    weekday = "";
  }
  const time = formatAppTime(new Date(ms), { hour: "2-digit", minute: "2-digit" }, active);
  return weekday ? `${weekday} ${time}` : time;
}

// "in 52m · 10:52" and "in 3h 20m · 13:20" inside a day (the clock in the operator's zone, nous_msg:b25f1b9e); "Fri 13 Nov 06:00" further out.
export function formatUntil(value: string | null | undefined, clock: number, settings?: DateTimeSettings, language: UiLanguage = "en"): string | null {
  const ms = timeMs(value);
  if (!Number.isFinite(ms)) return null;
  const diffMs = ms - clock;
  if (diffMs <= 0) return uiText(language, "now");
  const minutes = Math.ceil(diffMs / 60_000);
  if (minutes >= 24 * 60) return resetMoment(ms, settings, language);
  const time = formatAppTime(ms, { hour: "2-digit", minute: "2-digit" }, settings);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return uiText(language, "in {time}", { time: `${!hours ? `${minutes}m` : rest ? `${hours}h ${rest}m` : `${hours}h`} · ${time}` });
}

export function availabilityLabel(availability: AvailabilityState, clock: number, settings?: DateTimeSettings): string {
  switch (availability.state) {
    case "available": return "Available";
    case "soon": {
      const until = formatUntil(availability.backAt, clock, settings);
      if (until === "now") return "Back now";
      return until ? `Back ${until}` : "Limit reached";
    }
    case "exhausted": return "Week exhausted";
    case "unknown": return "No data";
    default: return "Offline";
  }
}
