import { useCallback, useEffect, useState } from "react";
import { GATEWAY_PROGRAM_PROVIDERS, NOUS_INVESTOR_CONTACTS, NOUS_INVESTOR_STAGES, NOUS_INVESTOR_TICKETS, NOUS_PROGRAM_TAGS, nousInvestorContact, nousInvestorStages, nousInvestorTicket,
  type NousInvestorContact, type NousInvestorStage, type NousInvestorTicket, nousProgramCategories, nousProgramGmailUrl, type GatewayPoolModels, type NousProgram, type NousProgramAffiliate, type NousProgramInvestor, type NousProgramBenefit, type NousProgramPage, type NousProgramStatus, type NousProgramTag,
  type NousProgramTier } from "@space/contracts";
import { useKeptState } from "../copilot-kit/kept-answers.js";
import { api } from "../../api.js";
import { formatAppDate, formatAppDateTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockChips, DockSearch, DockState } from "../dock-kit/DockKit.js";
import { PoolModels } from "../space-gateway/PoolModels.js";
import { ChevronDown, ChevronRight, ExternalLink, Handshake, Rocket, RotateCcw, Users } from "../ui-theme/app-icons.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { startVisiblePoll } from "../../use-pane-polling.js";

/**
 * Startup programs (operator 3/11 20:09 WIB, plan clipboard:17yLAnH5ZpyF): every program, one line each under its
 * parent (or project), with counts on top. A line opens its details and mail timeline only when clicked (operator rule 3/11: information
 * opens when he chooses; nothing opens or moves by itself).
 */
const POLL_MS = 60_000;
type Filter = "all" | "approved" | "progress" | "waiting" | "rejected" | "reapply" | "other";
const STATUS_LABELS: Record<NousProgramStatus, string> = { APPROVED: "Approved", REJECTED: "Rejected", IN_PROGRESS: "In progress", APPLIED: "Waiting for a reply",
  DRAFT: "Draft", NOT_APPLIED: "Not applied", EXPIRED: "Expired", CANCELLED: "Cancelled" };
// Operator 11/11 (nous_msg:a5e13d01): an approval whose completion still waits on the provider is listed under Approved and Waiting.
export const awaitingCompletion = (p: NousProgram) => p.status === "APPROVED" && p.awaitingCompletion === true;
const FILTERS: Array<[Filter, string, (program: NousProgram) => boolean]> = [
  ["all", "All", () => true], ["approved", "Approved", (p) => p.status === "APPROVED"], ["progress", "In progress", (p) => p.status === "IN_PROGRESS"],
  ["waiting", "Waiting", (p) => p.status === "APPLIED" || awaitingCompletion(p)], ["rejected", "Rejected", (p) => p.status === "REJECTED"],
  ["reapply", "To re-apply", (p) => Boolean(p.reapply?.needed)],
  ["other", "Other", (p) => ["DRAFT", "NOT_APPLIED", "EXPIRED", "CANCELLED"].includes(p.status)]
];
// Grouped tags (operator 6/11 21:42 WIB, nous_msg:f0287998) as type chips and a badge on each line; 7/11 (nous_msg:02ad746e): these five
// only, each program's categories by nousProgramCategories.
const TAG_LABELS: Record<NousProgramTag, string> = { "cash-grants": "Cash", "ai-tokens": "AI tokens", "server-access": "Servers/Cloud", "dev-tools": "Dev tools", perks: "Perks", choose: "Choose" };
export const programTags = nousProgramCategories;
// Investor tags (operator 3/12, nous_msg:afe845ab): the ticket it starts at, the stages it backs, whether it replied or met us.
const TICKET_LABELS: Record<NousInvestorTicket, string> = { "under-100k": "Under 100K", "100k-250k": "100K–250K", "250k-500k": "250K–500K", "500k-1m": "500K–1M",
  "1m-5m": "1M–5M", "5m-plus": "5M+", unpublished: "Ticket not published" };
const STAGE_LABELS: Record<NousInvestorStage, string> = { idea: "Idea", angel: "Angel", "pre-seed": "Pre-seed", seed: "Seed", "series-a": "Series A", "series-b-plus": "Series B+", growth: "Growth" };
const CONTACT_LABELS: Record<NousInvestorContact, string> = { meeting: "Meeting held", replied: "Replied", "no-reply": "No reply yet", "not-contacted": "Not contacted" };
export const investorTicket = (program: NousProgram) => nousInvestorTicket(program.investor?.checkSize);
export const investorStages = (program: NousProgram) => nousInvestorStages(program.investor);
export const investorContact = nousInvestorContact;
const toggled = <T,>(set: ReadonlySet<T>, id: T) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; };
const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
const day = (value: string | null | undefined) => value ? formatAppDate(value) : null;
const money = (value: number, currency: string, cents = 0) => {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: cents }).format(value); } catch { return `${value.toLocaleString()} ${currency}`; }
};

const BENEFIT_LABELS: Record<NousProgramBenefit["status"], string> = { ACTIVE: "Active", PENDING: "Pending", USED_UP: "Used up", EXPIRED: "Expired", NOT_VERIFIED: "Not verified" };
const TIER_LABELS: Record<NousProgramTier["status"], string> = { REACHED: "Reached", PENDING: "Under review", NEXT: "Next if approved", LATER: "After that" };
type Amount = NousProgramBenefit["total"];
const sumByCurrency = (amounts: Amount[], cents = 0): string | null => {
  const sums = new Map<string, number>();
  // A number without a currency is a count (NVIDIA DLI's "20 course codes"), not dollars.
  for (const amount of amounts) if (typeof amount?.value === "number" && amount.currency) {
    const currency = amount.currency.toUpperCase();
    sums.set(currency, (sums.get(currency) ?? 0) + amount.value);
  }
  return sums.size ? [...sums].map(([currency, value]) => money(value, currency, cents)).join(" · ") : null;
};
/** The active benefits' monthly value summed per currency ("$1,200 · €40"); lines without a number are left out. */
export const monthlyTotal = (benefits: NousProgramBenefit[]) => sumByCurrency(benefits.filter((line) => line.status === "ACTIVE").map((line) => line.perMonth));
/** How much of a benefit is used, when both numbers are in the same currency. */
export function usedPercent(line: NousProgramBenefit): number | null {
  const total = line.total?.value, used = line.used?.value ?? (typeof total === "number" && typeof line.remaining?.value === "number" ? total - line.remaining.value : null);
  if (typeof total !== "number" || total <= 0 || typeof used !== "number") return null;
  return Math.round(Math.min(100, Math.max(0, (used / total) * 100)));
}

/** How much of the approved amounts is used, per currency ("3.9% ($499.60)"): the used values of approved programs' lines whose used and
 * total share the currency, against the approved amounts in it. */
export function approvedUsed(programs: NousProgram[]): string | null {
  const approved = new Map<string, number>(), used = new Map<string, number>();
  for (const program of programs.filter((entry) => entry.status === "APPROVED")) {
    if (typeof program.amount?.value === "number") {
      const currency = (program.amount.currency ?? "USD").toUpperCase();
      approved.set(currency, (approved.get(currency) ?? 0) + program.amount.value);
    }
    for (const line of program.benefits) {
      const currency = line.used?.currency?.toUpperCase();
      if (typeof line.used?.value === "number" && currency && line.total?.currency?.toUpperCase() === currency) used.set(currency, (used.get(currency) ?? 0) + line.used.value);
    }
  }
  const parts = [...used].filter(([currency]) => approved.get(currency)).map(([currency, value]) => {
    const exact = new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
    return `${(Math.round((value / approved.get(currency)!) * 1000) / 10).toLocaleString()}% (${exact})`;
  });
  return parts.length ? parts.join(" · ") : null;
}

const MONTH_MS = 30.44 * 86_400_000;
/** What an approved program is worth: its amount, else its benefit lines (a total, or a monthly value × the months it runs; a year when no end is known). */
function worth(program: NousProgram): Amount[] {
  if (typeof program.amount?.value === "number") return [program.amount];
  return program.benefits.map((line) => {
    if (typeof line.total?.value === "number" || typeof line.perMonth?.value !== "number") return line.total;
    const end = line.validUntil ?? program.validUntil, start = program.decidedAt;
    const months = end && start ? Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / MONTH_MS)) : 12;
    return { ...line.perMonth, value: line.perMonth.value * months };
  });
}
/** The approved totals per currency in two lines (operator 7/11 14:26 WIB, nous_msg:02ad746e): cash paid into our account, and credits and perks,
 * which are not cash. Every APPROVED entry counts, activation steps open or not, cents kept (they match the registry's sums); amounts without a number are left out. */
export function approvedTotals(programs: NousProgram[]): { cash: string | null; credits: string | null; creditPrograms: NousProgram[] } {
  const approved = programs.filter((program) => program.status === "APPROVED");
  const isCash = (program: NousProgram) => nousProgramCategories(program).includes("cash-grants");
  const creditPrograms = approved.filter((program) => !isCash(program));
  return { cash: sumByCurrency(approved.filter(isCash).flatMap(worth), 2), credits: sumByCurrency(creditPrograms.flatMap(worth), 2), creditPrograms };
}

/** Whether we use a program (operator 26/11 10:14 WIB, nous_msg:36bdf34f), from the registry's benefit lines: "used" when an active line has
 * usage above zero or a project it is allocated to; "unused" when nothing is granted (not approved, awaiting completion, only pending/used-up/expired
 * lines) or every active line measured zero; otherwise "unknown" (no line, or no usage measured). */
export type ProgramUsage = "used" | "unused" | "unknown";
export function programUsage(program: NousProgram): ProgramUsage {
  if (program.status !== "APPROVED") return "unused";
  // A usage verified from evidence (operator 26/11, nous_msg:2d0eb603) wins over what the lines suggest.
  if (program.usage) return program.usage.state === "USED" ? "used" : "unused";
  const spent = (line: NousProgramBenefit) => line.used?.value ?? (typeof line.total?.value === "number" && typeof line.remaining?.value === "number" ? line.total.value - line.remaining.value : null);
  if (program.benefits.some((line) => (line.status === "ACTIVE" || line.status === "USED_UP") && ((spent(line) ?? 0) > 0 || line.allocations.length > 0))) return "used";
  // "Not in use" only from evidence: every active line measured at exactly 0, or every line expired. Unmeasured or awaiting completion is unknown.
  const active = program.benefits.filter((line) => line.status === "ACTIVE");
  if ((active.length > 0 && active.every((line) => spent(line) === 0)) || (program.benefits.length > 0 && program.benefits.every((line) => line.status === "EXPIRED"))) return "unused";
  return "unknown";
}
const USAGE_LABELS: Record<ProgramUsage, string> = { used: "In use", unused: "Not in use", unknown: "Usage unknown" };

/** The amount ranges (operator 26/11, nous_msg:36bdf34f) by the card's value: worth() summed over currencies (€ counts as its number, no conversion
 * exists here); null when the program names no number. */
export type AmountRange = "over10k" | "5k-10k" | "1k-5k" | "under1k";
const AMOUNT_RANGES: Array<[AmountRange, string]> = [["over10k", "> 10,000"], ["5k-10k", "5,000–10,000"], ["1k-5k", "1,000–5,000"], ["under1k", "< 1,000"]];
export function amountRange(program: NousProgram): AmountRange | null {
  const values = worth(program).flatMap((amount) => typeof amount?.value === "number" && amount.currency ? [amount.value] : []);
  if (!values.length) return null;
  const value = values.reduce((sum, next) => sum + next, 0);
  return value > 10_000 ? "over10k" : value >= 5_000 ? "5k-10k" : value >= 1_000 ? "1k-5k" : "under1k";
}

/** The soonest date still ahead (a reply due, a re-apply date, an expiry), or a reply already overdue. */
export function nextDate(program: NousProgram, now = Date.now()): { label: string; at: string; overdue?: boolean } | null {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const ahead = ([["Reply by", program.status === "APPLIED" || program.status === "IN_PROGRESS" ? program.expectedReplyBy : null],
    ["Re-apply", program.reapply?.needed ? program.reapply.when : null], ["Valid until", program.validUntil]] as Array<[string, string | null | undefined]>)
    .filter((entry): entry is [string, string] => Boolean(entry[1]) && Date.parse(entry[1]!) >= today).sort((a, b) => a[1].localeCompare(b[1]))[0];
  if (ahead) return { label: ahead[0], at: ahead[1] };
  return program.status === "APPLIED" && program.expectedReplyBy ? { label: "Reply overdue since", at: program.expectedReplyBy, overdue: true } : null;
}

/** A program another page links to (Vercel for Startups ⇄ its partner investors); `at` reopens the same one. */
export type NousProgramFocus = { id: string; at: number };

export function NousPrograms({ page, active, focus = null, onOpenLinked }: { page: NousProgramPage; active: boolean; focus?: NousProgramFocus | null;
  onOpenLinked?(page: NousProgramPage, id: string): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [programs, setPrograms] = useKeptState<NousProgram[]>(`programs.${page}`);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [tag, setTag] = useState<NousProgramTag | null>(null);
  const [company, setCompany] = useState<string | null>(null);
  const [usage, setUsage] = useState<ProgramUsage | null>(null);
  const [ranges, setRanges] = useState<ReadonlySet<AmountRange>>(new Set());
  const [tickets, setTickets] = useState<ReadonlySet<NousInvestorTicket>>(new Set());
  const [stages, setStages] = useState<ReadonlySet<NousInvestorStage>>(new Set());
  const [contact, setContact] = useState<NousInvestorContact | null>(null);
  const [query, setQuery] = useState("");
  const [groupBy, setGroupBy] = useState<"parent" | "project">("parent");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [pools, setPools] = useState<GatewayPoolModels | null>(null);
  // The other side of the investor links: startup programs read the investors that unlock them, investors the programs they unlock.
  const [linked, setLinked] = useState<NousProgram[]>([]);
  const load = useCallback(async () => {
    // The gateway pools' supported models for the AI-token rows (cached by the API; ADMIN only, so anyone else sees none).
    if (page === "startup") void api.gatewayPoolModels().then(setPools).catch(() => undefined);
    if (page !== "affiliate") void api.nousPrograms(page === "startup" ? "investors" : "startup").then((answer) => setLinked(answer.programs)).catch(() => undefined);
    try { setPrograms((await api.nousPrograms(page)).programs); setError(null); } catch (failure) { setError(messageOf(failure, "The programs could not be loaded.")); }
  }, [page, setPrograms]);
  useEffect(() => {
    if (!active) return;
    void load();
    return startVisiblePoll(() => void load(), POLL_MS);
  }, [active, load]);
  useEffect(() => {
    if (!focus) return;
    setFilter("all"); setQuery(""); setTag(null); setCompany(null); setUsage(null); setRanges(new Set()); setTickets(new Set()); setStages(new Set()); setContact(null);
    setOpen((current) => new Set(current).add(focus.id));
  }, [focus]);
  const loaded = programs !== null;
  useEffect(() => { if (focus && loaded) document.getElementById(`nous-program-row-${focus.id}`)?.scrollIntoView?.({ block: "center" }); }, [focus, loaded]);
  const chosen = [tag, company, usage, contact].filter(Boolean).length + ranges.size + tickets.size + stages.size;
  const linksOf = (program: NousProgram) => program.page === "investors"
    ? linked.filter((other) => program.investor?.partnerOf.includes(other.id))
    : linked.filter((other) => other.investor?.partnerOf.includes(program.id));
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = (programs ?? []).filter((program) => words.every((word) => [program.parent, program.program, program.project, program.account,
    program.company, program.statusReason, program.notes, program.nextAction, program.whatItIs, program.howWeUse, program.affiliate?.network, program.affiliate?.publisherId,
    program.investor?.kind, program.investor?.focus, program.investor?.geography, ...program.contacts].some((field) => field?.toLowerCase().includes(word))));
  // A type chip (6/11) and a status chip combine; the status counts follow the type, the type counts the status (operator 7/11, nous_msg:e7255379).
  // Usage (one chip) and amount ranges (any OR-ed) join them with AND (operator 26/11, nous_msg:36bdf34f); each row's counts follow the other filters.
  const byTag = (program: NousProgram) => !tag || programTags(program).includes(tag);
  const byCompany = (program: NousProgram) => !company || program.company === company;
  const byUsage = (program: NousProgram) => !usage || programUsage(program) === usage;
  const byRange = (program: NousProgram) => { const range = amountRange(program); return ranges.size === 0 || (range !== null && ranges.has(range)); };
  // Investor tickets and stages OR within their row (any chosen), the reply state is one chip; all join the rest with AND.
  const byTicket = (program: NousProgram) => tickets.size === 0 || tickets.has(investorTicket(program));
  const byStage = (program: NousProgram) => stages.size === 0 || investorStages(program).some((id) => stages.has(id));
  const byContact = (program: NousProgram) => !contact || investorContact(program) === contact;
  const byInvestor = (program: NousProgram) => byTicket(program) && byStage(program) && byContact(program);
  const tagged = (list: NousProgram[]) => list.filter((program) => byTag(program) && byCompany(program) && byUsage(program) && byRange(program) && byInvestor(program));
  const others = (program: NousProgram) => byTag(program) && byCompany(program) && byUsage(program) && byRange(program);
  // The applying company (operator 16/11, nous_msg:52aab269) filters like a type chip; only the companies some program names are offered.
  const companies = [...new Set((programs ?? []).flatMap((program) => program.company ? [program.company] : []))].sort();
  const inScope = tagged(matching);
  const inStatus = matching.filter(FILTERS.find(([id]) => id === filter)![2]);
  const shown = tagged(inStatus);
  const groups = new Map<string, NousProgram[]>();
  for (const program of shown) {
    const key = (groupBy === "parent" ? program.parent : program.project) ?? t("No project");
    groups.set(key, [...groups.get(key) ?? [], program]);
  }
  const totals = programs ? approvedTotals(tagged(programs)) : null;
  // Used stays on the credits line: cash is not spent through a provider.
  const used = totals ? approvedUsed(totals.creditPrograms) : null;
  const toggle = (id: string) => setOpen((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const Icon = page === "startup" ? Rocket : page === "investors" ? Users : Handshake;

  return (
    <div className="nous-decisions nous-programs">
      {error ? <div><p role="alert">{t(error)}</p><DockButton onClick={() => void load()}>{t("Retry")}</DockButton></div> : null}
      {programs === null && !error ? <DockState kind="loading" title={t("Loading the programs")} /> : null}
      {programs?.length === 0 ? <DockState kind="empty" icon={Icon} title={t("No programs yet")}
        detail={t("Nous fills this list from the programs registry (space_programs) and the data panes' files.")} /> : null}
      {programs?.length ? <>
        <DockChips label={t("Show programs")} value={filter} onChange={setFilter}
          options={FILTERS.map(([id, label, test]) => ({ id, label: t(label), count: inScope.filter(test).length, ...(id === "reapply" ? { tone: "attention" as const } : {}) }))} />
        {page !== "affiliate" || companies.length ? <details className="nous-programs-filters">
        <summary>{t("Filters")}{chosen ? ` · ${chosen}` : ""}</summary>
        {page === "startup" ? <div className="dock-kit-chips nous-programs-tags" role="group" aria-label={t("Program types")}>
          {NOUS_PROGRAM_TAGS.map((id) => {
            const count = inStatus.filter((program) => programTags(program).includes(id) && byCompany(program) && byUsage(program) && byRange(program)).length;
            return (
              <button key={id} type="button" className="dock-kit-chip" aria-pressed={tag === id} disabled={count === 0 && tag !== id} onClick={() => setTag((on) => on === id ? null : id)}
                {...(id === "cash-grants" ? { title: t("Only money paid into our account: grants, prizes, bounties paid, investment") } : {})}>
                {t(TAG_LABELS[id])}<span className="dock-kit-chip-count">{count}</span>
              </button>
            );
          })}
        </div> : null}
        {page === "startup" ? <div className="dock-kit-chips nous-programs-tags" role="group" aria-label={t("Program usage")}>
          {(Object.keys(USAGE_LABELS) as ProgramUsage[]).map((id) => {
            const count = inStatus.filter((program) => programUsage(program) === id && byTag(program) && byCompany(program) && byRange(program)).length;
            return (
              <button key={id} type="button" className="dock-kit-chip" aria-pressed={usage === id} disabled={count === 0 && usage !== id} onClick={() => setUsage((on) => on === id ? null : id)}>
                {t(USAGE_LABELS[id])}<span className="dock-kit-chip-count">{count}</span>
              </button>
            );
          })}
        </div> : null}
        {page === "startup" ? <div className="dock-kit-chips nous-programs-tags" role="group" aria-label={t("Program amounts")}>
          {AMOUNT_RANGES.map(([id, label]) => {
            const count = inStatus.filter((program) => amountRange(program) === id && byTag(program) && byCompany(program) && byUsage(program)).length;
            return (
              <button key={id} type="button" className="dock-kit-chip" aria-pressed={ranges.has(id)} disabled={count === 0 && !ranges.has(id)}
                onClick={() => setRanges((on) => { const next = new Set(on); if (next.has(id)) next.delete(id); else next.add(id); return next; })}>
                {label}<span className="dock-kit-chip-count">{count}</span>
              </button>
            );
          })}
        </div> : null}
        {page === "investors" ? <div className="dock-kit-chips nous-programs-tags" role="group" aria-label={t("Investor tickets")}>
          {NOUS_INVESTOR_TICKETS.map((id) => {
            const count = inStatus.filter((program) => investorTicket(program) === id && others(program) && byStage(program) && byContact(program)).length;
            return (
              <button key={id} type="button" className="dock-kit-chip" aria-pressed={tickets.has(id)} disabled={count === 0 && !tickets.has(id)}
                title={t("The first cheque the investor starts at")} onClick={() => setTickets((on) => toggled(on, id))}>
                {t(TICKET_LABELS[id])}<span className="dock-kit-chip-count">{count}</span>
              </button>
            );
          })}
        </div> : null}
        {page === "investors" ? <div className="dock-kit-chips nous-programs-tags" role="group" aria-label={t("Investor stages")}>
          {NOUS_INVESTOR_STAGES.map((id) => {
            const count = inStatus.filter((program) => investorStages(program).includes(id) && others(program) && byTicket(program) && byContact(program)).length;
            return (
              <button key={id} type="button" className="dock-kit-chip" aria-pressed={stages.has(id)} disabled={count === 0 && !stages.has(id)} onClick={() => setStages((on) => toggled(on, id))}>
                {t(STAGE_LABELS[id])}<span className="dock-kit-chip-count">{count}</span>
              </button>
            );
          })}
        </div> : null}
        {page === "investors" ? <div className="dock-kit-chips nous-programs-tags" role="group" aria-label={t("Investor replies")}>
          {NOUS_INVESTOR_CONTACTS.map((id) => {
            const count = inStatus.filter((program) => investorContact(program) === id && others(program) && byTicket(program) && byStage(program)).length;
            return (
              <button key={id} type="button" className="dock-kit-chip" aria-pressed={contact === id} disabled={count === 0 && contact !== id} onClick={() => setContact((on) => on === id ? null : id)}>
                {t(CONTACT_LABELS[id])}<span className="dock-kit-chip-count">{count}</span>
              </button>
            );
          })}
        </div> : null}
        {companies.length ? <div className="dock-kit-chips nous-programs-tags" role="group" aria-label={t("Applying companies")}>
          {companies.map((id) => {
            const count = inStatus.filter((program) => program.company === id && byTag(program) && byUsage(program) && byRange(program) && byInvestor(program)).length;
            return (
              <button key={id} type="button" className="dock-kit-chip" aria-pressed={company === id} disabled={count === 0 && company !== id} onClick={() => setCompany((on) => on === id ? null : id)}>
                {id}<span className="dock-kit-chip-count">{count}</span>
              </button>
            );
          })}
        </div> : null}
        </details> : null}
        {totals?.cash || totals?.credits ? <div className="nous-programs-total">
          <span>{t("Approved in total")}</span>
          <p>{t("Cash")}: <strong>{totals.cash ?? money(0, "USD")}</strong></p>
          <p>{t("Credits & perks (not cash)")}: <strong>{totals.credits ?? money(0, "USD")}</strong>{used ? <> · {t("Used")} <strong>{used}</strong></> : null}</p>
        </div> : null}
        <div className="nous-programs-tools">
          <DockSearch value={query} onChange={setQuery} label={t("Search programs")} />
          <DockChips label={t("Group programs")} value={groupBy} onChange={setGroupBy} options={[{ id: "parent", label: t("By parent") }, { id: "project", label: t("By project") }]} />
        </div>
        {shown.length === 0 ? <p className="nous-programs-none">{t("No program matches.")}</p> : null}
        <div className="nous-programs-list">
        {[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([name, rows]) => (
          <section key={name} className="nous-programs-group" aria-label={name}>
            {rows.length > 1 ? <h3>{name} <span>{rows.length}</span></h3> : null}
            <ul>
              {rows.map((program) => <ProgramRow key={program.id} program={program} other={rows.length > 1 ? groupBy === "parent" ? program.project : program.parent : [program.parent, program.project].filter(Boolean).join(" · ")}
                pool={pools?.data.find((entry) => entry.provider === GATEWAY_PROGRAM_PROVIDERS[program.id])}
                links={linksOf(program)} onOpenLinked={onOpenLinked}
                expanded={open.has(program.id)} onToggle={() => toggle(program.id)} t={t} />)}
            </ul>
          </section>
        ))}
        </div>
      </> : null}
    </div>
  );
}

const INVESTOR_KINDS: Record<NousProgramInvestor["kind"], string> = { VC: "VC fund", ACCELERATOR: "Accelerator", ANGEL: "Angel", ANGEL_NETWORK: "Angel network",
  INCUBATOR: "Incubator", CORPORATE_VC: "Corporate VC", STUDIO: "Venture studio", PUBLIC_FUND: "Public fund" };

/** What an investor is (operator 1/12): kind, stages, ticket, where and what it backs, and how well SpaceApp fits. */
function Investor({ investor, t }: { investor: NousProgramInvestor; t(text: string): string }) {
  const fact = (label: string, value: string | null) => value ? <><dt>{t(label)}</dt><dd>{value}</dd></> : null;
  return (
    <dl className="nous-goal-facts nous-program-use" aria-label={t("Investor")}>
      {fact("Kind", t(INVESTOR_KINDS[investor.kind]))}{fact("Stages", investor.stages.join(", "))}{fact("Ticket", investor.checkSize)}
      {fact("Geography", investor.geography)}{fact("Focus", investor.focus)}{fact("Fit for SpaceApp", investor.fit && t(FIT_LABELS[investor.fit]))}
    </dl>
  );
}
const FIT_LABELS = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" } as const;

/** What an affiliate approval gives (operator 14/11, nous_msg:de448bc711204fdb832cf926); the sign-in is a Vault handle only. */
function Affiliate({ affiliate, t }: { affiliate: NousProgramAffiliate; t(text: string): string }) {
  const fact = (label: string, value: string | number | null) => value === null || value === "" ? null : <><dt>{t(label)}</dt><dd>{value}</dd></>;
  return (
    <dl className="nous-goal-facts nous-program-use" aria-label={t("Affiliate")}>
      {fact("Network", affiliate.network)}{fact("Publisher ID", affiliate.publisherId)}{fact("Commission", affiliate.commission)}{fact("Cookie days", affiliate.cookieDays)}
      {fact("Tracking link", affiliate.trackingLink)}{fact("Coupons and feed", affiliate.couponFeed)}{fact("Payout", affiliate.payout)}{fact("Sign-in (Vault)", affiliate.signIn)}
    </dl>
  );
}

function ProgramRow({ program, other, pool, links, onOpenLinked, expanded, onToggle, t }: { program: NousProgram; other: string | null;
  pool: GatewayPoolModels["data"][number] | undefined; links: NousProgram[]; onOpenLinked?(page: NousProgramPage, id: string): void; expanded: boolean; onToggle(): void;
  t(text: string, vars?: Record<string, string | number>): string }) {
  const next = nextDate(program);
  // Operator 7/11 16:19 WIB (nous_msg:8cb6b284): every approved entry shows what the whole grant is worth, the same worth() as the totals.
  const value = program.status === "APPROVED" ? sumByCurrency(worth(program)) : null;
  const bodyId = `nous-program-${program.id}`;
  const fact = (label: string, value: string | null | undefined) => value ? <><dt>{t(label)}</dt><dd>{value}</dd></> : null;
  return (
    <li id={`nous-program-row-${program.id}`} className={`nous-program is-${program.status.toLowerCase()}${expanded ? " is-open" : ""}`}>
      <button type="button" className="nous-program-head" aria-expanded={expanded} aria-controls={bodyId} onClick={onToggle}>
        <span className="nous-program-chevron" aria-hidden="true">{expanded ? <ChevronDown /> : <ChevronRight />}</span>
        <span className="nous-program-name">{program.program}{other ? <small>{other}</small> : null}</span>
        {program.page === "startup" ? programTags(program).map((id) => <span key={id} className={`nous-program-tag is-${id}`}>{TAG_LABELS[id as NousProgramTag] ? t(TAG_LABELS[id as NousProgramTag]) : id}</span>) : null}
        {program.page === "startup" ? <span className={`nous-program-tag is-usage-${programUsage(program)}`} title={program.usage?.evidence}>{t(USAGE_LABELS[programUsage(program)])}</span> : null}
        {program.company ? <span className="nous-program-tag is-company" title={t("Company that applied")}>{program.company}</span> : null}
        {program.investor ? <span className="nous-program-tag is-company">{t(INVESTOR_KINDS[program.investor.kind])}</span> : null}
        {program.page === "investors" ? <>
          <span className={`nous-program-tag is-contact-${investorContact(program)}`}>{t(CONTACT_LABELS[investorContact(program)])}</span>
          {investorTicket(program) !== "unpublished" ? <span className="nous-program-tag is-ticket" title={program.investor?.checkSize ?? undefined}>{t("From {ticket}", { ticket: t(TICKET_LABELS[investorTicket(program)]) })}</span> : null}
          {investorStages(program).map((id) => <span key={id} className="nous-program-tag is-stage">{t(STAGE_LABELS[id])}</span>)}
        </> : null}
        {program.page === "investors" ? links.map((link) => <span key={link.id} className="nous-program-tag is-ai-tokens" title={link.program}>{t("{name} partner", { name: link.parent })}</span>) : null}
        {program.page === "startup" && links.length ? <span className="nous-program-tag is-company">{t(links.length === 1 ? "1 partner investor" : "{count} partner investors", { count: links.length })}</span> : null}
        {program.affiliate?.network || program.affiliate?.commission ? <span className="nous-program-amount">{[program.affiliate.network, program.affiliate.commission].filter(Boolean).join(" · ")}</span> : null}
        <span className={`nous-program-status is-${program.status.toLowerCase()}`}>{t(awaitingCompletion(program) ? "Approved · waiting for completion" : STATUS_LABELS[program.status])}</span>
        {program.amount && !program.affiliate?.commission ? <span className="nous-program-amount">{program.amount.text}</span> : null}
        {value ? <span className="nous-program-worth" title={t("Indicative value of the whole grant")}>≈ {value}</span> : null}
        {next ? <span className={`nous-program-next${next.overdue ? " is-overdue" : ""}`}>{t(next.label)} {day(next.at)}</span> : null}
        {pool ? <span className="nous-program-benefit-count nous-program-gateway" title={pool.error ?? undefined}>
          {pool.models ? t("Space Gateway · {count} models", { count: pool.models.length }) : t("Space Gateway")}</span> : null}
        {program.benefits.length ? <span className="nous-program-benefit-count">{t(program.benefits.length === 1 ? "1 benefit" : "{count} benefits", { count: program.benefits.length })}</span> : null}
        {program.reapply?.needed ? <span className="nous-program-reapply" title={program.reapply.why ?? t("To re-apply")}><RotateCcw aria-hidden="true" />{t("Re-apply")}</span> : null}
      </button>
      {expanded ? (
        <div id={bodyId} className="nous-program-body">
          {/* R73 (operator 4/11 15:09 WIB): what it is and how we use it, first. */}
          {program.whatItIs || program.howWeUse ? <dl className="nous-goal-facts nous-program-use">{fact("What it is", program.whatItIs)}{fact("How we use it", program.howWeUse)}</dl> : null}
          {program.affiliate ? <Affiliate affiliate={program.affiliate} t={t} /> : null}
          {program.investor ? <Investor investor={program.investor} t={t} /> : null}
          {links.length ? <div className="nous-program-links" role="group" aria-label={t(program.page === "investors" ? "Its backing unlocks" : "Backing by one of these investors unlocks it")}>
            <h4>{t(program.page === "investors" ? "Its backing unlocks" : "Backing by one of these investors unlocks it")} <span>{links.length}</span></h4>
            {links.map((link) => <DockButton key={link.id} onClick={() => onOpenLinked?.(link.page, link.id)}>{link.parent} › {link.program}</DockButton>)}
          </div> : null}
          <PoolModels entry={pool} />
          {program.tiers.length || program.nextAction ? <Tiers tiers={program.tiers} nextAction={program.nextAction} t={t} /> : null}
          {program.benefits.length ? <Benefits benefits={program.benefits} t={t} /> : null}
          <dl className="nous-goal-facts">
            {fact("Parent organization", program.parent)}{fact("Applying company", program.company)}{fact("Project", program.project)}{fact("Why", program.statusReason)}
            {fact("Applied", day(program.appliedAt))}{fact("Reply expected by", day(program.expectedReplyBy))}{fact("Decided", day(program.decidedAt))}
            {fact("Valid until", day(program.validUntil))}{fact("Amount", program.amount?.text)}{fact("Commitments", program.commitments)}
            {fact("Account", program.account)}{fact("Contacts", program.contacts.join(", "))}{fact("Next action", program.nextAction)}
            {program.reapply?.needed ? fact("Re-apply", [program.reapply.why, program.reapply.when ? t("from {date}", { date: day(program.reapply.when)! }) : null].filter(Boolean).join(" · ") || t("Yes")) : null}
            {fact("Notes", program.notes)}{fact("Sources", program.sources.join(", "))}{fact("Updated", formatAppDateTime(program.updatedAt))}
          </dl>
          {/^https?:\/\//i.test(program.url ?? "") ? <a className="nous-program-link" href={program.url!} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />{t("Program page")}</a> : null}
          <h4>{t("Mails")} <span>{program.mails.length}</span></h4>
          {program.mails.length ? (
            <ol className="nous-program-mails">
              {program.mails.map((mail, index) => {
                const gmail = nousProgramGmailUrl(mail);
                return (
                  <li key={`${mail.date}-${index}`} className={`is-${mail.direction.toLowerCase()}`}>
                    <span className="nous-program-mail-when">{formatAppDateTime(mail.date)} · {t(mail.direction === "SENT" ? "Sent" : "Received")}{mail.gmailAccount ? ` · ${mail.gmailAccount}` : ""}</span>
                    <span className="nous-program-mail-subject">{mail.subject || t("(no subject)")}</span>
                    <span className="nous-program-mail-who">{mail.from} → {mail.to.join(", ")}</span>
                    {gmail ? <a href={gmail} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />{t("Open in Gmail")}</a> : null}
                  </li>
                );
              })}
            </ol>
          ) : <p className="nous-goal-history-empty">{t("No mail recorded.")}</p>}
        </div>
      ) : null}
    </li>
  );
}

function Benefits({ benefits, t }: { benefits: NousProgramBenefit[]; t(text: string, vars?: Record<string, string | number>): string }) {
  const monthly = monthlyTotal(benefits);
  // One card per line: the dock is narrow, so its facts wrap under their labels instead of a table's cut-off columns.
  const fact = (label: string, value: string | null | undefined) => value ? <span><b>{t(label)}</b> {value}</span> : null;
  return (
    <section className="nous-program-benefits" aria-label={t("What we got")}>
      <h4>{t("What we got")} <span>{benefits.length}</span>{monthly ? <em>{t("{amount} a month", { amount: monthly })}</em> : null}</h4>
      <ul>
        {benefits.map((line, index) => {
          const percent = usedPercent(line);
          const used = [line.used ? t("used {amount}", { amount: line.used.text }) : null, line.remaining ? t("left {amount}", { amount: line.remaining.text }) : null,
            line.usageAt ? t("as of {date}", { date: day(line.usageAt)! }) : null].filter(Boolean).join(" · ");
          return (
            <li key={`${line.what}-${index}`} className={`is-${line.status.toLowerCase()}`}>
              <div className="nous-program-benefit-head">
                <strong>{line.what}</strong>
                <span className={`nous-program-benefit-status is-${line.status.toLowerCase()}`}>{t(BENEFIT_LABELS[line.status])}</span>
              </div>
              <div className="nous-program-benefit-facts">
                {fact("Account", line.account)}{fact("Per month", line.perMonth?.text)}{fact("Total", line.total?.text)}{fact("Usage", used)}
                {fact("Valid until", day(line.validUntil))}
              </div>
              {percent !== null ? <div className="nous-program-benefit-meter">
                <meter min={0} max={100} value={percent} aria-hidden="true" /><span>{t("{percent}% used", { percent })}</span>
              </div> : null}
              {line.allocations.length ? <small className="nous-program-allocations">{line.allocations.map((share, at) => (
                <span key={`${share.project}-${at}`} title={share.purpose ?? undefined}>{share.project}{share.percent !== null ? ` ${share.percent}%` : ""}</span>
              ))}</small> : null}
              {line.notes ? <small className="nous-program-benefit-notes" title={line.notes}>{line.notes}</small> : null}
              {line.source ? <small className="nous-program-source" title={line.source}>{t("Source")}: {line.source}</small> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Tiers({ tiers, nextAction, t }: { tiers: NousProgramTier[]; nextAction: string | null; t(text: string, vars?: Record<string, string | number>): string }) {
  const next = tiers.find((tier) => tier.status === "PENDING") ?? tiers.find((tier) => tier.status === "NEXT");
  return (
    <section className="nous-program-tiers" aria-label={t("Tiers and next step")}>
      <h4>{t("Tiers and next step")}</h4>
      {nextAction ? <p><strong>{t("Next step")}:</strong> {nextAction}</p> : null}
      {next ? <p className="nous-program-if-approved"><strong>{t("If approved")}:</strong> {next.name}{next.gives ? ` — ${next.gives}` : ""}{next.amount ? ` (${next.amount.text})` : ""}</p> : null}
      {tiers.length ? (
        <ol>
          {tiers.map((tier, index) => (
            <li key={`${tier.name}-${index}`} className={`is-${tier.status.toLowerCase()}`}>
              <span className={`nous-program-tier-status is-${tier.status.toLowerCase()}`}>{t(TIER_LABELS[tier.status])}</span>
              <strong>{tier.name}</strong>
              {tier.gives ? <span>{t("Gives")}: {tier.gives}{tier.amount ? ` (${tier.amount.text})` : ""}</span> : tier.amount ? <span>{tier.amount.text}</span> : null}
              {tier.requires ? <span>{t("Requires")}: {tier.requires}</span> : null}
              {tier.source ? <small className="nous-program-source">{tier.source}</small> : null}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
