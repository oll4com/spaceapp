import type { NousDecision, NousTurnFacts, RoomAgentEvent, SpaceNotification } from "@space/contracts";
import type { NousLedgerRow, RailDecisionCount } from "@space/db";
import { localDayHour, NOUS_REVIEW_WINDOW_MS, renderDailyReview, type NousDeferral } from "./daily-review.js";

/** R10-19: the daily review's turns that may fail in one local day before it waits for the next (the first ask and 2 retries). */
export const NOUS_REVIEW_MAX_FAILED = 3;

export type StandingResult = "STARTED" | "QUEUED" | "OFF" | "PAUSED";

export interface DailyReviewSources {
  facts(owner: string, since: string): Promise<NousTurnFacts[]>;
  decisions(owner: string): Promise<NousDecision[]>;
  /** Nous's NOUS notifications (cards and focus requests), for the review's questions to the operator. */
  cards?(owner: string): Promise<SpaceNotification[]>;
  /** R20-asks-1: the owner's browser handoff notices. */
  handoffs?(owner: string): Promise<SpaceNotification[]>;
  /** 2/11 rule 6: the owner's notifications since then (every source). */
  needsYou?(owner: string, since: string): Promise<SpaceNotification[]>;
  /** Plan clipboard:7L5KyWp3kQsP step 5: the copilots' and the agents' cards (held copilot questions, needs-you without "Checked first"). */
  asks?(owner: string): Promise<SpaceNotification[]>;
  /** R65 (goal ee5a573e β): the window's cards held because Space had the answer, and the lessons of that kind. */
  cardHolds?(owner: string, since: string): Promise<{ rule: number; memory: number; lessons: string[] }>;
  /** The operator's answers in every copilot rail (goal 7365014c-b); absent where Space has no database. */
  rails?(owner: string, since: string): Promise<RailDecisionCount[]>;
  /** Goal 7365014c-e: the decision ledger's rows since then. */
  ledger?(owner: string, since: string): Promise<NousLedgerRow[]>;
  /** Queue item 21: the room monitor's events of the owner's rooms (the unblocking sample). */
  waits?(owner: string, since: string): Promise<RoomAgentEvent[]>;
  timeZone(owner: string): Promise<string>;
  /** R11-2 (5): the failed space_db_query tool rows since then (their PostgreSQL code and guessed name). */
  dbFailures?(owner: string, since: string): Promise<Array<{ dbCode: string; dbGuess?: string | null }>>;
  /** R17-6: the day's failed space_mail_read calls' mailCode. */
  mailFailures?(owner: string, since: string): Promise<string[]>;
  /** Sentry plan step 8: the review's Sentry lines (new issues per release deployed since then). */
  sentry?(since: string): Promise<string[]>;
  /** RSI: the change ledger's lines for the review (rsi/review.ts). */
  rsi?(owner: string): Promise<string[]>; paneWatch?(owner: string, since: string): Promise<string[]>; // Pane Watch step 11
  /** R11-7: whether the turn wrote its findings: a space_files_write to nous/upgrades/queue.md or a space_note that went through. */
  turnWrote?(owner: string, turnId: string): Promise<boolean>;
  /** R10-19: a REVIEW turn of the owner runs or waits in the queue now (the service's own retry included). */
  busy?(owner: string): boolean;
  /** Load (plan clipboard:f4SH36t3fJ6c): the reviewed day's average utilization against the day before. */
  load?(owner: string): Promise<string | null>;
  /** Plan clipboard:ctqx7SPqkWR2 step 6: the token table (Nous per turn kind and goal, the most expensive panes, 5-hour peaks). */
  tokens?(owner: string, since: string): Promise<string | null>;
  /** D (plan clipboard:ZWJJdBgHm64Z): the In progress counts kept at 09:00 and 21:00, and the open requests with no act for 6 hours. */
  requests?(owner: string, since: string): Promise<NonNullable<Parameters<typeof renderDailyReview>[0]["requests"]>>;
  /** R22-5: the DATE waits and time follow-ups Nous set since then (its tool rows' meta.deferral). */
  deferrals?(owner: string, since: string): Promise<NousDeferral[]>;
}

interface DailyReviewTurnDeps {
  deps: { review?: DailyReviewSources; standing(owner: string, reason: "REVIEW", text: string): Promise<StandingResult> };
  reviewed: Map<string, string>;
  askedAt: Map<string, number>;
  settled: Map<string, string>;
  warn: (details: Record<string, unknown>, message: string) => void;
}

/** Starts today's review turn when it is due and none ran today (the facts rows say, so a restart asks nothing twice). */
export async function dailyReviewTurn({ deps, reviewed, askedAt, settled, warn }: DailyReviewTurnDeps, owner: string, hour: number, at: number): Promise<StandingResult | null> {
  const zone = await deps.review!.timeZone(owner).catch(() => "UTC");
  const local = localDayHour(at, zone);
  if (local.hour < hour || settled.get(owner) === local.day) return null;
  const since = new Date(at - NOUS_REVIEW_WINDOW_MS).toISOString();
  const facts = await deps.review!.facts(owner, since);
  // A FAILED or STOPPED REVIEW is no review: the next tick asks again, at most 3 such rows a day.
  const today = facts.filter((turn) => turn.reason === "REVIEW" && localDayHour(Date.parse(turn.startedAt), zone).day === local.day);
  // A TIMEOUT counts as the day's review only when it wrote findings; else it is retried under the same cap.
  const wrote = async (turn: NousTurnFacts) => deps.review!.turnWrote ? await deps.review!.turnWrote(owner, turn.turnId).catch(() => true)
    : ["space_note", "space_files_write"].some((name) => (turn.tools[name]?.calls ?? 0) > (turn.tools[name]?.failed ?? 0));
  const bareTimeouts: NousTurnFacts[] = [];
  for (const turn of today.filter((entry) => entry.status === "TIMEOUT")) if (!(await wrote(turn))) bareTimeouts.push(turn);
  const failed = [...today.filter((turn) => turn.status === "FAILED" || turn.status === "STOPPED"), ...bareTimeouts].sort((a, b) => a.endedAt.localeCompare(b.endedAt));
  if (today.length > failed.length) { settled.set(owner, local.day); reviewed.set(owner, local.day); return null; }
  if (failed.length >= NOUS_REVIEW_MAX_FAILED || bareTimeouts.length >= 2) {
    settled.set(owner, local.day);
    reviewed.set(owner, local.day);
    warn({ owner, day: local.day, failed: failed.length, timeouts: bareTimeouts.length }, "Nous daily review failed 3 times (or timed out twice without writing) today: no more retries until tomorrow.");
    return null;
  }
  // Asked already: only a failure that ended after the ask, with no REVIEW running or queued (its own retry), asks again.
  if (reviewed.get(owner) === local.day) {
    const newest = failed.at(-1);
    if (!newest || Date.parse(newest.endedAt) < (askedAt.get(owner) ?? 0)) return null;
    reviewed.delete(owner);
  }
  if (deps.review!.busy?.(owner)) return null;
  const load = await deps.review!.load?.(owner).catch(() => null);
  const tokenTable = await deps.review!.tokens?.(owner, since).catch(() => null);
  const text = [renderDailyReview({ facts, decisions: await deps.review!.decisions(owner).catch(() => []),
    cards: await deps.review!.cards?.(owner).catch(() => []) ?? [], ...(deps.review!.rails ? { rails: await deps.review!.rails(owner, since).catch(() => null) } : {}),
    ...(deps.review!.ledger ? { ledger: await deps.review!.ledger(owner, since).catch(() => []) } : {}),
    ...(deps.review!.waits ? { waits: await deps.review!.waits(owner, since).catch(() => []) } : {}),
    ...(deps.review!.dbFailures ? { dbFailures: await deps.review!.dbFailures(owner, since).catch(() => []) } : {}),
    ...(deps.review!.mailFailures ? { mailFailures: await deps.review!.mailFailures(owner, since).catch(() => []) } : {}),
    ...(deps.review!.sentry ? { sentry: await deps.review!.sentry(since).catch(() => ["- Not read: the Sentry reading failed."]) } : {}),
    ...(deps.review!.rsi ? { rsi: await deps.review!.rsi(owner).catch(() => []) } : {}), ...(deps.review!.paneWatch ? { paneWatch: await deps.review!.paneWatch(owner, since).catch(() => ["- Not read: the Pane Watch reading failed."]) } : {}),
    ...(deps.review!.handoffs ? { handoffs: await deps.review!.handoffs(owner).catch(() => []) } : {}),
    ...(deps.review!.needsYou ? { needsYou: await deps.review!.needsYou(owner, since).catch(() => []) } : {}),
    ...(deps.review!.asks ? { asks: await deps.review!.asks(owner).catch(() => []) } : {}),
    ...(deps.review!.cardHolds ? { cardHolds: await deps.review!.cardHolds(owner, since).catch(() => undefined) } : {}),
    ...(deps.review!.requests ? { requests: await deps.review!.requests(owner, since).catch(() => undefined) } : {}),
    ...(deps.review!.deferrals ? { deferrals: await deps.review!.deferrals(owner, since).catch(() => []) } : {}), since, day: local.day, hour }), load, tokenTable].filter(Boolean).join("\n\n");
  const result = await deps.standing(owner, "REVIEW", text);
  if (result === "STARTED" || result === "QUEUED") { reviewed.set(owner, local.day); askedAt.set(owner, at); }
  return result;
}
