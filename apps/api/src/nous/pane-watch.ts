import { z } from "zod";
import type { NousOverview, Pane, Room } from "@space/contracts";
import { NOUS_PANE_VERDICTS, type NousPaneCheck, type NousPaneChecksRepository, type NousPaneVerdict, type PaneReportStatus } from "@space/db";
import type { DashboardAgentsSample } from "../room-routes.js";
import { paneLabel } from "./digest.js";

/**
 * Nous's pane watch (operator request 2026-10-17, plan clipboard:MAongwnxq9Ro): Nous never forgets a pane. Every read of a
 * pane records when Nous last checked it; space_pane_checked adds a verdict and the next check. A pane is due when it was
 * never checked, at its next check, or after 30 minutes (60 while it works). AGENT_PROOF rooms are other agents' tests.
 */
const MINUTE = 60_000;
/** A KEEP_OPEN or WAITING_OTHER check given no nextCheckInMinutes looks again after this long. */
export const KEEP_OPEN_DEFAULT_MINUTES = 30;
export const PANE_DUE_IDLE_MS = 30 * MINUTE;
export const PANE_DUE_WORKING_MS = 60 * MINUTE;
/** Operator 15/12 (engproj:-WkTg_6jDMi6): no verdict keeps a pane that is not working out of the round past 60 minutes without a new check. */
export const PANE_HOLD_MAX_MS = 60 * MINUTE;
const WORKING_REPORTS = new Set<PaneReportStatus>(["STARTED", "PROGRESS", "TODO", "HEARTBEAT"]);

/**
 * Operator 8/11 20:04 BKK (nous_msg:67c4b21b: "the Cloud Identity plan waits for your actions", with no Needs you card behind it): the first
 * sentence saying something waits for the operator, or null. Negated ones ("δεν σε περιμένει τίποτα", "nothing waits for you") say none.
 * Here, not in service.ts, because tools.ts uses it too (service.ts imports tools.ts).
 */
// Score 15/11 (nous_msg:549e67fc, 5 outcomes 03:37-06:53 UTC): "waits on the owner's 6-scope grant" and "waits on operator decision" are the same wait.
// Operator 13/11 14:39 BKK: decisions or answers left to the operator ("Οι αποφάσεις Α–ΣΤ που είναι δικές σου") wait on them too.
const WAITS_ON_OPERATOR = /(?<!\p{L})(?:περιμεν(?:ει|ουν|ω) (?:εσενα|δικες σου|τα χερια σου|απο ε?σενα|τον (?:operator|χειριστη))|σε περιμεν(?:ει|ουν)|αποφασ(?:η|εις)[^.;!?\n]{0,60}δικες σου|δικες σου αποφασεις|(?:περιμενω|χρειαζ(?:ομαι|εται|ονται)) (?:την |τις )?(?:αποφαση|αποφασεις|απαντηση|απαντησεις) σου)(?!\p{L})|\bwait(?:s|ing)? (?:for|on) (?:your?|(?:the )?operator|(?:the )?owner's)\b|\bneeds? (?:your (?:hands|actions?|answers?|decisions?)|the operator|the owner's)\b|\b(?:pending|outstanding) operator decisions?\b|\boperator decisions? (?:pending|needed|required|left)\b|\bdecisions? (?:for|left to|up to) (?:you|the operator)\b|\bawaiting your (?:answers?|decisions?)\b/gu;
// Daily Nous errors 13/11 (corrections 188, 190; «Η κάρτα για τον κωδικό είναι ήδη στο Needs you» 4 times 11:45-11:49 UTC while Space held it for Nous):
// a card said to be in Needs you, or visible to the operator, is a claim the operator's Needs you list must back too.
const IN_NEEDS_YOU = /(?<!\p{L})(?:ειναι|μπηκ\p{L}*|ανεβηκ\p{L}*|βρισκ\p{L}*|εμφανιζ\p{L}*)(?: (?!δεν |οχι )\S+){0,6}? (?:στ(?:ο|α|ις)|σε) needs you\b|(?<!\p{L})(?:ειναι|εγιν\p{L}*) (?:\S+ )?ορατ\p{L}* (?:σε σενα|σου|στον χειριστη)|\b(?:is|are|'s|'re|sits?|shows?|showing)(?: (?!not\b|never\b|no\b)\S+){0,4}? (?:in|on) (?:your |the )?needs you\b|\bvisible to (?:you|the operator)\b/gu;
// Daily Nous errors 16/11 («… δεν σήμαινε ότι κάτι περιμένει εσένα»): a negation up to 6 words earlier in the same clause, or "δεν … ότι/that"
// before it, says none; a clause ends at , ; : ( — or at και/and/αλλά/but, so "το build δεν πέρασε και περιμένει εσένα" is still a claim.
const NEGATION = String.raw`(?:^|\s)(?:δεν|μην|ουτε|τιποτα|κανεν\p{L}*|κανεις|nothing|none|no|not|never|doesn't|don't|didn't|isn't|wasn't)`;
const NOT_WAITING = new RegExp(`${NEGATION}(?: \\S+){0,6} $|${NEGATION} .*\\s(?:οτι|πως|that) `, "u");
const CLAUSE_BREAK = /^.*(?:[,;:(—–]|\s(?:και|and|αλλα|but|ομως)\s)/su;
// A screen label is not a claim: «quoted», "quoted", `code` or two+ words in capitals (ΣΕ ΠΕΡΙΜΕΝΟΥΝ, WAITING FOR YOU; Eva/Andy 16/11 08:41 BKK)
// is blanked before folding, which would lowercase it and drop its backticks.
const SCREEN_LABEL = /«[^»]*»|"[^"]*"|“[^”]*”|`[^`]*`|(?<!\p{L})\p{Lu}{2,}(?:[ \t]+\p{Lu}{2,})+(?!\p{L})/gu;
export function firstClaim(text: string, pattern: RegExp): string | null {
  const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").replace(/[*_`]/g, "").toLowerCase();
  return text.split(/(?<=[.!?;…])\s+|\n+/).map((sentence) => sentence.trim()).find((sentence) => {
    const plain = fold(sentence.replace(SCREEN_LABEL, " "));
    return [...plain.matchAll(pattern)].some((match) => !NOT_WAITING.test(plain.slice(0, match.index).replace(CLAUSE_BREAK, " ")));
  }) ?? null;
}
export const waitsOnOperatorClaim = (text: string) => firstClaim(text, WAITS_ON_OPERATOR);
// Operator 4/12 and 5/12 («οι δοκιμες ειναι αποκλειστικα του spaceapp και του nous ως ενορχηστρωτης»): a wait for a test («μέχρι τη δοκιμή στο κινητό», "the operator's test") is never the operator's wait.
const PHONE_TEST_WAIT = /(?<!\p{L})(?:wait\p{L}*|await\p{L}*|pending|until|till|περιμεν\p{L}*|αναμεν\p{L}*|αναμονη|μεχρι)(?:\s+\S+){0,4}?\s+(?:(?:your |the |an? )?(?:phone|mobile)[- ]tests?\b|test(?:s|ing)? (?:\S+ ){0,3}on (?:your |the |a )?(?:phone|mobile)\b|δοκιμ\p{L}* (?:\S+ )?(?:στο|σε) κινητο(?!\p{L}))|\b(?:phone|mobile)[- ]tests? (?:is |still )*(?:pending|outstanding)\b|(?<!\p{L})δοκιμ\p{L}* (?:\S+ )?στο κινητο (?:εκκρεμ\p{L}*|μενει|δεν εχει γινει)|\bwait(?:s|ing)? (?:for|on) (?:your|(?:the )?operator'?s?|(?:the )?owner'?s) (?:\S+ )?tests?\b|\b(?:your|(?:the )?operator's) tests? (?:is |still )*(?:pending|outstanding)\b|(?<!\p{L})περιμεν\p{L}* (?:\S+ )?δοκιμ\p{L}* σου(?!\p{L})/gu;
export const phoneTestWaitClaim = (text: string) => firstClaim(text, PHONE_TEST_WAIT);
/** A card item asking the operator to run a test: on their phone, box or computer, or of SpaceApp, Nous, an APK or a build. */
export const OPERATOR_PHONE_TEST = /\b(?:test|tests|testing|try|check|verify)\b[^.\n]{0,80}\b(?:on|from|with|in) (?:your|the) (?:real )?(?:phone|mobile|handset|box|tv|pc|computer|laptop|device|nous (?:cloud )?app)\b|\b(?:phone|mobile|device|box)[- ]tests?\b|\b(?:test|tests|testing|try|verify)\b[^.\n]{0,60}\b(?:spaceapp|nous|apk|teleport|fast\.\d+)\b|(?<!\p{L})(?:τεστ|δοκιμ\p{L}*|δοκ[ιί]μασ\p{L}*)(?!\p{L})[^.\n]{0,80}(?:κινητ|box|υπολογιστ|τηλεόρασ|τηλεορασ|συσκευ|spaceapp|nous|apk)/iu;
export const LAB_TEST_RULE = "Tests are SpaceApp's and Nous's alone, Nous orchestrating (operator 4/12, 5/12: «οι δοκιμες ειναι αποκλειστικα του spaceapp και του nous ως ενορχηστρωτης»): "
  + "never the operator's wait, card or hands. Send a pane to run it: a phone/APK test on the Android lab public-host emulator (scripts/space-app-studio-apk-proof.mjs, or the lab tools "
  + "in Space Memory «Android lab public-host»), a box through the lab's mock box, a web page in a browser pane; it reports what it showed.";
/** A hold for a text that waits on a test (`card`: asks the operator to run one), with `next` saying what to do instead; null when none does. */
export function labTestHold(texts: string[], next: string, card = false): [string, string] | null {
  const said = texts.find((text) => card ? OPERATOR_PHONE_TEST.test(text) : phoneTestWaitClaim(text));
  return said === undefined ? null : [card ? "Tests are SpaceApp's and Nous's" : "A test waits on SpaceApp and Nous, not the operator", `"${said.length > 160 ? `${said.slice(0, 157)}...` : said}" ${card ? "asks the operator to run a test" : "waits on a test"}. ${LAB_TEST_RULE} ${next}`];
}
// Step log 4-5/12 (~20 holds): a decision or card raised with no pane (refs.paneId null) is behind a wait whose note names its 8-char short id.
export const namesShortId = (note: string, id: string) => { const short = id.slice(id.indexOf(":") + 1, id.indexOf(":") + 9); return short.length === 8 && note.includes(short); };
// Step log 7/12 03:23Z (Eva/Cody): the card Nous had just raised with no pane went unnamed, so it switched to WAITING_DATE instead of naming its id.
export const unpanedCardHint = (cards: Array<{ id: string; title?: string; paneId?: string | null; roomId?: string | null }>, roomId: string) => {
  const open = cards.filter((card) => !card.paneId && (!card.roomId || card.roomId === roomId));
  return open.length ? ` If it waits on ${open.map((card) => `${card.id} ("${card.title ?? ""}")`).join(" or ")}, name that id in the note.` : "";
};
// lessons-pane-pileup 27/11 (~58 open panes, many kept by KEEP_OPEN verdicts "waits on promote/third party"): a promote is the operator's
// and a third party's reply comes by mail or a card, so neither needs the pane that finished; text folded as firstClaim folds it.
const WAITS_WITHOUT_PANE = /(?<!\p{L})(?:wait\p{L}*|await\p{L}*|pending|until|περιμεν\p{L}*|αναμεν\p{L}*|μεχρι)(?:\s+\S+){0,6}?\s+(?:promot\p{L}*|third[- ]part\p{L}*|τριτ(?:ο|ου|ων|οι|ους)(?!\p{L})|vendor\p{L}*|supplier\p{L}*|προμηθευτ\p{L}*|(?:\S+\s+){0,2}(?:reply|answer|response) from|απαντηση (?:απο|του|της|των))/gu;
export const waitsWithoutPaneClaim = (text: string) => firstClaim(text, WAITS_WITHOUT_PANE);
/** Operator 3/12 («οσα ειναι να γινει κατι στο μελλον να μπει η εργασια τους σε τασκ»): a look over an hour away is a task bound to the pane, which reopens it. */
export const waitsLaterClaim = (args: { note?: string | null | undefined; nextCheckInMinutes?: number | undefined }) => waitsWithoutPaneClaim(args.note ?? "")
  ?? ((args.nextCheckInMinutes ?? 0) > 60 ? args.note?.trim() || `a look in ${args.nextCheckInMinutes} min` : null);
/** queue 3/12 REVIEW (idle-panes: Bruno/Nik WAITING_DATE "Bound to a scheduled task … closes after its turn runs", Bruno/Bob "Recurring … task"): a note that keeps a pane for its task. */
export const boundTaskClaim = (text: string) => firstClaim(text, /(?<!\p{L})(?:tasks?|τασκ\p{L}*)(?!\p{L})/gu);
/** Only Nous's answers are checked for it: a Done summary may well say a card went to Needs you and was answered. */
export const inNeedsYouClaim = (text: string) => firstClaim(text, IN_NEEDS_YOU);

export const paneCheckedArgsSchema = z.object({
  room: z.string().trim().min(1).max(200).describe("The room's name as shown in the world (or its id)."),
  pane: z.string().trim().min(1).max(160).describe("The pane's name in that room."),
  verdict: z.enum(NOUS_PANE_VERDICTS).describe("OK_WORKING, WAITING_OPERATOR, WAITING_DATE (only a real date: give nextCheckInMinutes), WAITING_OTHER (someone else, no date known: the pane stays open, no reopen task), NEEDS_ACTION, BLOCKED, OPERATOR_TEST (the operator's own test pane: drive it while its task runs; once that task is done it is saved and closed like any finished pane), or KEEP_OPEN (a finished pane Space must not list for closing until nextCheckInMinutes: say why in the note)."),
  note: z.string().trim().optional().describe("One line: what you saw or what it waits for."),
  nextCheckInMinutes: z.number().int().min(1).max(20_160).optional().describe("When to look again (minutes to the date for WAITING_DATE, required: its close adds the task that reopens the pane then); KEEP_OPEN or WAITING_OTHER without it looks again in 30 minutes; other verdicts without it follow the 30/60-minute rule.")
});
export type PaneCheckedArgs = z.infer<typeof paneCheckedArgsSchema>;

export interface PaneWatchEntry {
  room: Room; pane: Pane; state: string | null; check: NousPaneCheck | null;
  dueAt: string; overdue: boolean;
  /** Its verdict's nextCheckAt was cut to PANE_HOLD_MAX_MS: the pane is back as NEEDS_ACTION. */
  holdExpired?: boolean;
}

/** Open panes of the owner's readable rooms (AGENT_PROOF rooms left out) with their last check and when they are due. */
export function paneWatchEntries(rooms: Array<{ room: Room; sample: DashboardAgentsSample | null }>, checks: NousPaneCheck[], now: number): PaneWatchEntry[] {
  const byPane = new Map(checks.map((check) => [check.paneId, check]));
  const entries: PaneWatchEntry[] = [];
  for (const { room, sample } of rooms) {
    if (room.kind === "AGENT_PROOF" || !sample) continue;
    for (const pane of sample.data) {
      if (pane.isClosed) continue;
      const state = sample.activity[pane.id] ?? null;
      const check = byPane.get(pane.id) ?? null;
      const checkedAt = check ? Date.parse(check.checkedAt) : now;
      const next = liveNextCheck(check);
      const due = !check ? now
        : next !== null ? (state === "working" ? next : Math.min(next, checkedAt + PANE_HOLD_MAX_MS))
        : checkedAt + (state === "working" ? PANE_DUE_WORKING_MS : PANE_DUE_IDLE_MS);
      const expired = next !== null && due < next && due <= now;
      entries.push({ room, pane, state, check, dueAt: new Date(due).toISOString(), overdue: due <= now, ...(expired ? { holdExpired: true } : {}) });
    }
  }
  return entries;
}

const verdictText = (verdict: NousPaneVerdict | null) => verdict ? verdict.toLowerCase().replace(/_/g, " ") : null;
const where = (entry: PaneWatchEntry) => `${entry.room.name}/${paneLabel(entry.pane)}`;

/** "checked 14:05 (waiting operator)" for a pane line of the world, in the owner's zone. */
export function paneCheckedText(entry: PaneWatchEntry | undefined, clock: (iso: string) => string): string | null {
  if (!entry) return null;
  if (!entry.check) return "never checked";
  const verdict = verdictText(entry.check.verdict);
  return `checked ${clock(entry.check.checkedAt)}${verdict ? ` (${verdict})` : ""}${entry.check.verdict === "KEEP_OPEN" ? ", keep open" : ""}`;
}

/** Queue 5/12 REVIEW (~12 "is not working" refusals in an hour): the world's pane line names the OK_WORKING space_pane_checked refuses (tools.ts), before the call. */
export function paneVerdictHint(pane: Pick<Pane, "mode" | "isClosed" | "createdAt">, activity: string | undefined, report: { status: PaneReportStatus } | undefined, now: number, operatorHold: string | null = null): string | null {
  if (pane.mode !== "TERMINAL" || pane.isClosed || !activity || activity === "working") return null;
  // 4-5/12 step log: 37 "save to memory" refused as operator-pane in a day, the line had said "save and close it" (operatorCloseHold, as the closeout reads it).
  if (operatorHold) return `the operator works there now (${operatorHold}): "save to memory" and close are refused until they stop; look again then`;
  if (report?.status === "DONE" || report?.status === "FAILED") return "finished: OK_WORKING is refused; save and close it, or KEEP_OPEN with the reason";
  return !report && activity === "idle" && now - Date.parse(pane.createdAt) > 120_000 ? "no work since it opened: OK_WORKING is refused, KEEP_OPEN too; close it (nothing to save) or send its task" : null;
}

/** The world's "Panes not checked" section; empty when every open pane is in date. */
export function renderPanesNotChecked(entries: PaneWatchEntry[], clock: (iso: string) => string): string {
  const due = entries.filter((entry) => entry.overdue);
  if (!due.length) return "";
  return ["## Panes not checked (never checked or due: read each, then record it with space_pane_checked)",
    ...due.map((entry) => `- ${where(entry)}${entry.state ? ` · ${entry.state}` : ""} · ${entry.check
      ? `checked ${clock(entry.check.checkedAt)}${entry.check.verdict ? ` (${verdictText(entry.check.verdict)})` : ""}, due ${clock(entry.dueAt)}`
      : "never checked"}${entry.holdExpired ? ` · NEEDS_ACTION: not working for 60+ min since your ${verdictText(entry.check!.verdict) ?? "check"}; act on it (next step, "continue", a card, or save and close), a new verdict only with a new reason` : ""}${entry.check?.verdict === "OPERATOR_TEST" ? " · the operator's test pane: close it after its save once its task is done" : ""}`)].join("\n");
}

/** The heartbeat's inbox line, null when no pane is due. */
export function paneRoundLine(entries: PaneWatchEntry[]): string | null {
  const due = entries.filter((entry) => entry.overdue);
  if (!due.length) return null;
  const names = due.map(where).join(", ");
  return `Pane round due: ${due.length} pane${due.length === 1 ? "" : "s"} overdue (${names}).`;
}

/** The dock's Panes cards. */
export function paneWatchOverview(entries: PaneWatchEntry[]): NonNullable<NousOverview["panes"]> {
  return entries.map((entry) => ({
    paneId: entry.pane.id, roomId: entry.room.id, room: entry.room.name, pane: paneLabel(entry.pane), state: entry.state,
    checkedAt: entry.check?.checkedAt ?? null, verdict: entry.check?.verdict ?? null, note: entry.check?.note ?? null,
    nextCheckAt: entry.check?.nextCheckAt ?? null, dueAt: entry.dueAt, overdue: entry.overdue
  }));
}

/** A read without a verdict moves checkedAt but keeps the old nextCheckAt; one not after checkedAt is spent, so the 30/60-minute rule applies from that read. */
export function liveNextCheck(check: Pick<NousPaneCheck, "checkedAt" | "nextCheckAt"> | null): number | null {
  const next = check?.nextCheckAt ? Date.parse(check.nextCheckAt) : null;
  return next !== null && next > Date.parse(check!.checkedAt) ? next : null;
}

export function createNousPaneWatch(deps: { repository: NousPaneChecksRepository; now?: () => number }) {
  const now = deps.now ?? Date.now;
  return {
    list: (owner: string) => deps.repository.list(owner),
    /** A done report ends an OK_WORKING verdict (operator 28/10): the pane is no longer working, whatever was recorded. */
    async clearWorking(owner: string, roomId: string, paneId: string): Promise<boolean> {
      const check = (await deps.repository.list(owner)).find((entry) => entry.paneId === paneId);
      if (check?.verdict !== "OK_WORKING") return false;
      // Keeps Nous's last check time: the pane's report is not a check by Nous.
      await deps.repository.record(owner, { paneId, roomId, at: check.checkedAt, verdict: { verdict: null, note: null, nextCheckAt: null } });
      return true;
    },
    /** A pane's own report: only a working one counts as a check; a finished, waiting, blocked or asking pane stays due until Nous reads it. */
    async reported(owner: string, roomId: string, paneId: string, status: PaneReportStatus): Promise<void> {
      // Operator 30/11 nous_msg:34afa01f «γιατι δεν εχεις ελενξει ολα τα room panes να δεις ποια εχουν ολοκληρωθει και ποια θελουν απο εσενα βοηθεια!!»:
      // every report reset the 30-minute clock, so finished and waiting panes never reached "Panes not checked" or the pane round.
      if (WORKING_REPORTS.has(status)) { await this.read(owner, roomId, paneId); return; }
      if (status === "DONE" || status === "FAILED") await this.clearWorking(owner, roomId, paneId);
    },
    /** Any read of a pane by Nous. */
    read: (owner: string, roomId: string, paneId: string) => deps.repository.record(owner, { paneId, roomId, at: new Date(now()).toISOString() }),
    async checked(owner: string, room: Room, pane: Pane, args: PaneCheckedArgs): Promise<{ ok: boolean; display: string; result: string; refused?: boolean }> {
      const at = now();
      // 2026-11-06 REVIEW (10 of 18 failed checks: KEEP_OPEN without nextCheckInMinutes): KEEP_OPEN looks again in 30 minutes by default.
      // Operator 18/12: a 60-minute default parked the pane (datePark) and closed/reopened it every hour; WAITING_DATE needs its date (refusal held in tool-holds.ts).
      if (args.verdict === "WAITING_DATE" && args.nextCheckInMinutes === undefined) return { ok: false, refused: true, display: `Not recorded for ${paneLabel(pane)}`,
        result: "WAITING_DATE needs nextCheckInMinutes: the minutes to the date the pane waits for (its close adds the task that reopens it then). Waiting on someone else with no date: WAITING_OTHER; kept for another reason: KEEP_OPEN with it; or WAITING_OPERATOR behind their card." };
      const minutes = args.nextCheckInMinutes ?? (args.verdict === "KEEP_OPEN" || args.verdict === "WAITING_OTHER" ? KEEP_OPEN_DEFAULT_MINUTES : undefined);
      const nextCheckAt = minutes ? new Date(at + minutes * MINUTE).toISOString() : null;
      await deps.repository.record(owner, { paneId: pane.id, roomId: room.id, at: new Date(at).toISOString(),
        verdict: { verdict: args.verdict, note: args.note?.trim() || null, nextCheckAt } });
      return { ok: true, display: `Checked ${paneLabel(pane)} in ${room.name}: ${verdictText(args.verdict)}`,
        result: `Recorded${nextCheckAt ? `; next check ${nextCheckAt}` : "; next check by the 30/60-minute rule"}.` };
    }
  };
}
export type NousPaneWatch = ReturnType<typeof createNousPaneWatch>;
