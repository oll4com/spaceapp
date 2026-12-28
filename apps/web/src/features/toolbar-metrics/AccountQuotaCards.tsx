import type { ReactNode } from "react";
import type { ApiProviderAccount } from "@space/contracts";
import type { DateTimeSettings } from "../date-time-settings/date-time-settings.js";
import { QUOTA_WARNING_THRESHOLD_PERCENT } from "../system-health/health-model.js";
import {
  availabilityLabel,
  formatUntil,
  type AccountAvailability,
  type AccountAvailabilityFilter,
  type AvailabilityState,
  type QuotaWindows,
} from "./account-availability.js";
import "./account-quotas.css";

export interface AccountQuotaRow {
  key: string;
  label: string | null;
  quota: QuotaWindows;
  threshold: number;
  weeklyScope?: string | null;
}

export interface AccountQuotaEntry {
  id: string;
  title: string;
  details: string[];
  availability: AvailabilityState;
  offlineLabel?: string;
  hint?: string;
  /** Extra lines under the hint or the rows (the Claude API key's Anthropic bill). */
  notes?: string[];
  rows: AccountQuotaRow[];
  /** A card without rows (Space Gateway's pool): the weeks its "free at reset" figure counts. */
  atReset?: QuotaWindows[];
  /** Why a card without rows has no "free at reset" figure. */
  atResetWhy?: string;
  // Remaining share of the tightest window, used to list the roomiest accounts first.
  capacity: number;
  action?: ReactNode;
}

export type AvailabilityCounts = Record<AccountAvailabilityFilter, number>;

export function countAvailability(entries: Pick<AccountQuotaEntry, "availability">[]): AvailabilityCounts {
  const counts: AvailabilityCounts = { all: entries.length, available: 0, soon: 0, exhausted: 0 };
  for (const entry of entries) {
    const state = entry.availability.state;
    if (state === "available" || state === "soon" || state === "exhausted") counts[state] += 1;
  }
  return counts;
}

const filterOptions: Array<{ key: AccountAvailabilityFilter; label: string; title: string }> = [
  { key: "all", label: "All", title: "Show every account" },
  { key: "available", label: "Available", title: "5h and weekly quota left now" },
  { key: "soon", label: "Back soon", title: "Limit reached; usable again within a few hours" },
  { key: "exhausted", label: "Exhausted", title: "Weekly quota used up until the weekly reset" },
];

export function AvailabilityFilterBar({ counts, value, onChange }: {
  counts: AvailabilityCounts;
  value: AccountAvailabilityFilter;
  onChange: (value: AccountAvailabilityFilter) => void;
}) {
  return (
    <div className="account-availability-filter" role="group" aria-label="Account availability">
      {filterOptions.map((option) => (
        <button
          key={option.key}
          type="button"
          className={`is-${option.key}${value === option.key ? " is-active" : ""}`}
          aria-pressed={value === option.key}
          aria-label={`${option.label} (${counts[option.key]})`}
          title={option.title}
          onClick={() => onChange(option.key)}
        >
          <b>{counts[option.key]}</b>
          <span>{option.key !== "all" ? <i className="account-availability-dot" aria-hidden="true" /> : null}{option.label}</span>
        </button>
      ))}
    </div>
  );
}

export function AvailabilityCountChips({ counts }: { counts: AvailabilityCounts }) {
  return (
    <span className="account-availability-counts">
      <span className="is-available" title={`${counts.available} available`}><i className="account-availability-dot" aria-hidden="true" />{counts.available}</span>
      <span className="is-soon" title={`${counts.soon} back soon`}><i className="account-availability-dot" aria-hidden="true" />{counts.soon}</span>
      <span className="is-exhausted" title={`${counts.exhausted} exhausted`}><i className="account-availability-dot" aria-hidden="true" />{counts.exhausted}</span>
    </span>
  );
}

function cellTone(remaining: number | null | undefined, threshold: number): "critical" | "warning" | "healthy" | "none" {
  if (remaining == null) return "none";
  if (remaining < threshold) return "critical";
  return remaining <= QUOTA_WARNING_THRESHOLD_PERCENT ? "warning" : "healthy";
}

const ACCOUNT_LOW_CREDIT_PERCENT = 10;

const toneTitle = { critical: "Exhausted", warning: "Near exhaustion", healthy: "Healthy" } as const;

function QuotaCell({ label, remaining, resetAt, threshold, clock, settings }: {
  label: string;
  remaining: number | null | undefined;
  resetAt: string | null | undefined;
  threshold: number;
  clock: number;
  settings?: DateTimeSettings;
}) {
  const tone = cellTone(remaining, threshold);
  const percent = remaining == null ? "—" : `${Math.round(remaining)}% left`;
  const until = formatUntil(resetAt, clock, settings);
  const note = remaining == null
    ? "No data"
    : until
      ? `${tone === "critical" ? "back" : "resets"} ${until}`
      : null;
  return (
    <div className={`account-quota-cell is-${tone}`}>
      <div className="account-quota-cell-head">
        <span>{label}</span>
        <strong title={tone === "none" ? undefined : `${label}: ${toneTitle[tone]} (${percent})`}>{percent}</strong>
      </div>
      <span
        className="account-quota-bar"
        role="meter"
        aria-label={`${label} remaining`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={remaining == null ? undefined : Math.round(remaining)}
      >
        <span style={{ width: `${Math.min(Math.max(remaining ?? 0, 0), 100)}%` }} />
      </span>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

/** Renders the "At reset" line for the weeks given, or "unknown (why)"; the page passes desktop-widgets/QuotaAtReset. */
export type AtResetRender = (weeks: QuotaWindows[], why: string) => ReactNode;

const lowerFirst = (text: string) => `${text[0]?.toLowerCase() ?? ""}${text.slice(1)}`;

export function AccountQuotaCard({ entry, clock, settings, atReset }: {
  entry: AccountQuotaEntry;
  clock: number;
  settings?: DateTimeSettings;
  atReset?: AtResetRender;
}) {
  const state: AccountAvailability = entry.availability.state;
  const pill = state === "offline" ? entry.offlineLabel ?? "Offline" : availabilityLabel(entry.availability, clock, settings);
  return (
    <li className={`toolbar-metric-account-card account-quota-card is-${state}`} data-availability={state}>
      <div className="account-quota-id">
        <div className="account-quota-head">
          <strong className="account-quota-title" title={entry.title}>{entry.title}</strong>
          {/* Only what needs attention gets a pill (operator 23/12: "Available" is redundant beside the bars). */}
          {state === "available" ? null : <span className={`account-availability-pill is-${state}`}>{pill}</span>}
        </div>
        {entry.details.length || entry.action ? (
          <div className="account-quota-meta">
            <small>{entry.details.join(" · ")}</small>
            {entry.action}
          </div>
        ) : null}
      </div>
      <div className="account-quota-body">
        {entry.rows.length ? entry.rows.map((row) => (
          <div key={row.key} className="account-quota-row">
            {row.label ? <span className="account-quota-row-label">{row.label}</span> : null}
            <div className="account-quota-cells">
              {/* A known week without a 5h figure: the account has no 5h limit (Codex Prolite). */}
              {row.quota.fiveHourRemainingPercent == null && row.quota.weeklyRemainingPercent != null ? null : (
                <QuotaCell
                  label="5h"
                  remaining={row.quota.fiveHourRemainingPercent}
                  resetAt={row.quota.fiveHourResetAt}
                  threshold={row.threshold}
                  clock={clock}
                  settings={settings}
                />
              )}
              <QuotaCell
                label={row.weeklyScope ? `Week · ${row.weeklyScope}` : "Week"}
                remaining={row.quota.weeklyRemainingPercent}
                resetAt={row.quota.weeklyResetAt}
                threshold={row.threshold}
                clock={clock}
                settings={settings}
              />
            </div>
            {atReset?.([row.quota], "no current weekly figure")}
          </div>
        )) : entry.hint ? <span className="toolbar-metric-dim">{entry.hint}</span> : null}
        {entry.rows.length ? null : atReset?.(
          entry.atReset ?? [],
          entry.atResetWhy ?? (state === "offline" ? lowerFirst(entry.offlineLabel ?? "offline") : "no current weekly figure"),
        )}
        {entry.notes?.map((note) => <span key={note} className="account-quota-note">{note}</span>)}
      </div>
    </li>
  );
}

const apiProviderStates: Record<ApiProviderAccount["status"], { state: AccountAvailability; pill: string }> = {
  CONNECTED: { state: "available", pill: "Connected" },
  EXHAUSTED: { state: "exhausted", pill: "Exhausted" },
  ERROR: { state: "exhausted", pill: "Error" },
  UNCONFIGURED: { state: "offline", pill: "Not set up" },
};

export function countApiProviders(accounts: ApiProviderAccount[]): AvailabilityCounts {
  return countAvailability(accounts.map((account) => ({ availability: { state: apiProviderStates[account.status].state, backAt: null } })));
}

const usd = (value: string | null | undefined) => (value && /^-?\$/.test(value) ? value : null);
const usdAmount = (value: string | null | undefined) => {
  const amount = Number(usd(value)?.replace(/[$,]/g, ""));
  return usd(value) && Number.isFinite(amount) ? amount : null;
};

/** An API provider's size: its balance, else its budget, else this month's spend. */
export const apiProviderSize = (account: ApiProviderAccount) => usdAmount(account.balance) ?? usdAmount(account.limit) ?? usdAmount(account.usage) ?? 0;

/** Largest accounts first (operator 17/12); equal sizes keep the server's order. */
export const sortApiProvidersBySize = (accounts: ApiProviderAccount[]) => [...accounts].sort((a, b) => apiProviderSize(b) - apiProviderSize(a));

/** The section header's sum of every reported balance. */
export function ApiProviderTotal({ accounts }: { accounts: ApiProviderAccount[] }) {
  const total = accounts.reduce((sum, account) => sum + Math.max(0, usdAmount(account.balance) ?? 0), 0);
  return total > 0 ? <span className="api-provider-total"><b>{formatCreditUsd(total)}</b> total balance</span> : null;
}

const pooledAccountStates: Record<NonNullable<ApiProviderAccount["pooledAccounts"]>[number]["status"], string> = {
  CONNECTED: "Connected",
  EXHAUSTED: "Exhausted",
  ERROR: "Error",
  PAUSED: "Paused",
};

const formatCreditReadAt = (readAt: string) => {
  const parsed = Date.parse(readAt);
  return Number.isNaN(parsed) ? readAt : `${new Date(parsed).toISOString().slice(0, 16).replace("T", " ")} UTC`;
};

const formatCreditUsd = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function PooledAccountCredits({ accounts }: { accounts: NonNullable<ApiProviderAccount["pooledAccounts"]> }) {
  return (
    <div className="api-provider-accounts">
      <span className="api-provider-accounts-title">Accounts</span>
      <ul>
        {accounts.map((member) => (
          <li key={member.label} className={`api-provider-account is-${member.status.toLowerCase()}`}>
            <div className="api-provider-account-head">
              <strong className="api-provider-account-name">{member.label}</strong>
              <span className="api-provider-account-state">{pooledAccountStates[member.status]}</span>
            </div>
            {member.credit ? (
              <small title={member.credit.scope}>
                {formatCreditUsd(member.credit.left)} left of {formatCreditUsd(member.credit.granted)} ({Math.min(100, Math.max(0, Math.round((member.credit.left / member.credit.granted) * 100)))}%) · read {formatCreditReadAt(member.credit.readAt)}{member.credit.stale ? " · stale, last known" : ""}
              </small>
            ) : <small>Balance not reported</small>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "$10000.00" and "15000000 tokens" with thousands separators. */
const grouped = (value: string) => value.replace(/\d{4,}/, (digits) => Number(digits).toLocaleString("en-US"));

/** API providers in the Accounts & quotas card look: the one figure that matters up front, a meter when the provider reports its credit share. */
export function ApiProviderCard({ account }: { account: ApiProviderAccount }) {
  const { state, pill } = apiProviderStates[account.status];
  // Google's limit is a period ("December MTD"), not an amount.
  const limit = account.limit && !Number.isNaN(Number.parseFloat(account.limit.replace("$", ""))) ? grouped(account.limit) : null;
  // Providers without a balance (the Claude API) report this month's spend as usage; a grant without a cost report shows its size, a free tier its use.
  const [caption, headline] = usd(account.balance) ? ["Balance", account.balance!]
    : usd(account.usage) ? ["Spent this month", account.usage!]
      : limit ? ["Granted", limit] : ["Used", account.usage];
  const remaining = limit ? account.remainingPercent : null;
  const facts = account.detail?.split(" · ").filter(Boolean) ?? [];
  return (
    <li className={`toolbar-metric-account-card account-quota-card api-provider-card is-${state}`} data-availability={state} data-provider={account.providerId}>
      <div className="account-quota-head">
        <strong className="account-quota-title">{account.label}</strong>
        <span className={`account-availability-pill is-${state}`}>{pill}</span>
      </div>
      {headline ? (
        <div className="api-provider-value">
          <small>{caption}</small>
          <strong>{grouped(headline)}</strong>
        </div>
      ) : null}
      {remaining != null ? (
        <QuotaCell label={`Of ${limit}`} remaining={remaining} resetAt={null} threshold={ACCOUNT_LOW_CREDIT_PERCENT} clock={0} />
      ) : null}
      {account.pooledAccounts && account.pooledAccounts.length > 1 ? <PooledAccountCredits accounts={account.pooledAccounts} /> : null}
      {/* Operator 17/11 (nous_msg:35d3e36f8d414784bde8e43f): the Claude API budget is typed by hand; Anthropic reports no balance. */}
      {account.providerId === "anthropic" && limit ? (
        <small className="api-provider-note">Budget set by you in Space Gateway › Settings › Anthropic billing; Anthropic does not report top-ups</small>
      ) : null}
      {facts.length ? (
        <details className="api-provider-details" open={account.status === "ERROR"}>
          <summary>Details</summary>
          <div className="api-provider-facts">{facts.map((fact) => <span key={fact}>{fact}</span>)}</div>
        </details>
      ) : null}
    </li>
  );
}
