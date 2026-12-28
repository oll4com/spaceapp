import { z } from "zod";
import { spaceRefSchema, WAIT_HOLDS, waitPoolsSchema, type DeployQueueTicket, type WaitHold } from "@space/contracts";
import type { NousFollowup, NousFollowupFacts, NousFollowupsRepository, NousFollowupTrigger } from "@space/db";
import { defaultDeployQueueRoot, readDeployQueueTicket } from "../deploy-queue.js";
import { defaultReleasesOptions } from "../instance-releases.js";
import { execGit } from "../worktrees/worktree-service.js";
import { LEFT_ITEMS_TTL_MS } from "./left-items.js";
import { NOUS_ITEM_HOLDS } from "./turn-items.js";
import { REQUEST_IDS, requestKey } from "./daily-review.js";
import type { NousTurnItem } from "./turn-items.js";
import { ABOUT_PANE, WAIT_REASON } from "../space-lines.js";

/**
 * Nous's follow-ups (plan clipboard:8s0ZNiO3q5ZT S3): "remind me when ..." back into its own inbox. A follow-up waits for a
 * time, for a merge-queue ticket (dev or stable) to end, or for a pane to finish its turn (or close), then fires once as an inbox
 * line. Per owner, persisted; the rows (status, outcome, times) are the audit. Nothing here acts on anything else.
 */
/** A ticket in one of these states has ended; CANCELLED too, so its follow-up does not wait forever. */
/** A merge-queue ticket id inside free words (a note, a wait). */
export const TICKET_IN_WORDS = /\bq-\d{8}-\d{6}-[0-9a-f]{4}\b/;
const ENDED = new Set<DeployQueueTicket["status"]>(["DEPLOYED", "FAILED", "CONFLICT", "CANCELLED"]);
/** The reason tools.ts appends to a follow-up the run-now gate let through on it. */
const WAIT_REASON_TAIL = new RegExp(`\\s*\\(${WAIT_REASON}([^]+)\\)\\s*$`);

/** engproj:2oBuNiIf7jaV (REVIEW 20/12, 6 of 29 could run today): the typed hold of a time follow-up; tools.ts marks one without it, daily-review.ts counts it. */
export const NOUS_FOLLOWUP_WAITS = WAIT_HOLDS;
// Token audit 21/11: a follow-up id written bare or as "followup:<id>" is that follow-up.
const followupRef = z.preprocess((value) => typeof value === "string" ? value.trim().replace(/^followup:/, "") : value, spaceRefSchema("followup"));
export const nousFollowupArgsSchema = z.object({
  op: z.enum(["add", "list", "cancel"]),
  note: z.string().trim().min(1).optional().describe("add: what to do when it fires, for yourself."),
  at: z.string().datetime({ offset: true }).optional().describe("add, on a time: when (ISO with offset), any time ahead."),
  inMinutes: z.number().int().min(1).max(43_200).optional().describe("add, on a time: in this many minutes."),
  ticket: z.string().trim().regex(/^q-\d{8}-\d{6}-[0-9a-f]{4}$/).optional().describe("add: when this merge-queue ticket ends (DEPLOYED, FAILED, CONFLICT, CANCELLED)."),
  room: z.string().trim().min(1).max(200).optional().describe("add, on a pane: the pane's room."),
  pane: z.string().trim().min(1).max(160).optional().describe("add: when this pane finishes its turn."),
  waitsOn: z.enum(NOUS_FOLLOWUP_WAITS).optional().describe("add, on a time over an hour: what holds it until then (TIME: a fixed date or ETA; OPERATOR; THIRD_PARTY; QUOTA_RESET: a used-up cap or quota, with pools when it is a provider's; TICKET and PANE_TURN are better given as ticket or room and pane). Without it the follow-up is set but marked as work that could run now."),
  pools: waitPoolsSchema.optional().describe("add, waitsOn QUOTA_RESET on a provider: every pool that can do this work (claude, codex, gemini; code is never gemini)."),
  about: z.enum(["UTILIZATION"]).optional().describe("add: UTILIZATION when it records what blocks filling idle capacity; the utilization push stays quiet until it fires (waitsOn TIME or OPERATOR)."),
  afterReboot: z.boolean().optional().describe("add, on a pane: true for a check after a reboot or host restart; if that pane closes at the reboot the server arms the check itself."),
  followup: followupRef.optional().describe("cancel: the follow-up's id."),
  replaces: followupRef.optional().describe("add: the open follow-up on the same request this one replaces (it is cancelled).")
});
export type NousFollowupArgs = z.infer<typeof nousFollowupArgsSchema>;

/** The work a follow-up's note names: an act naming one of them moves its turn item. */
// format: id-prefix
export const FOLLOWUP_REFS = /\b(?:nous_msg|clipboard|engproj|pane|nous_decision|notification|task):[A-Za-z0-9_-]{6,}|\bq-\d{8}-\d{6}-[0-9a-f]{4}\b/g;
export interface NousFollowupsDeps {
  repository: NousFollowupsRepository;
  /** Puts a line into the owner's inbox (the Nous service's notice); `onDone` runs after the turn that carried it completed, `onDiscard` when it was dropped. */
  notice(owner: string, key: string, line: string, onDone?: () => Promise<void>, onDiscard?: () => Promise<void>, items?: NousTurnItem[]): Promise<void>;
  /** A ticket's status in either merge queue, null when it is not found. */
  ticketStatus?(ticketId: string): Promise<DeployQueueTicket["status"] | null>;
  /** Queue item 14: false when the pane is closed or gone, null when it cannot be read now (the follow-up then waits). */
  paneOpen?(paneId: string): Promise<boolean | null>;
  /** 9/11 REVIEW (stale room names in notes): "Andy (pane:…) in room Cleo (room:…)" now, null when the pane is gone. */
  paneWhere?(paneId: string): Promise<string | null>;
  now?: () => number;
}

/** Reads both queues (stable's and dev's); a ticket is in one of them. */
export async function readTicket(ticketId: string, roots = [defaultDeployQueueRoot, defaultReleasesOptions.devQueueRoot]): Promise<DeployQueueTicket | null> {
  // The ticket's own file: a finished ticket past the report's recent window still answers.
  for (const root of roots) {
    const ticket = await readDeployQueueTicket(ticketId, root).catch(() => null);
    if (ticket) return ticket;
  }
  return null;
}
/** A ticket whose file the queue no longer keeps is on stable when main carries its "Merge queue <id>:" merge commit (13/11: a 5/11 ticket kept a parked plan waiting). */
const mergedTickets = new Map<string, { at: number; merged: Promise<boolean> }>();
export async function ticketMergedOnMain(ticketId: string, root: string): Promise<boolean> {
  // It reads git's whole log and the Inbox asks at every change: a landed ticket stays landed, another is asked again after 10 minutes.
  const key = `${root}\u0000${ticketId}`;
  const kept = mergedTickets.get(key);
  if (kept && (Date.now() - kept.at < 600_000 || await kept.merged)) return kept.merged;
  const merged = execGit(root, ["log", "main", "-1", "--format=%H", "--fixed-strings", `--grep=Merge queue ${ticketId}:`], 5_000).then((found) => found.code === 0 && found.stdout.trim() !== "", () => false);
  mergedTickets.set(key, { at: Date.now(), merged });
  return merged;
}
export const readTicketStatus = async (ticketId: string, roots?: string[]): Promise<DeployQueueTicket["status"] | null> => (await readTicket(ticketId, roots))?.status ?? null;

/** R44-2: the ids a follow-up's note waits on; two open follow-ups never name the same one. R47-2: every copilot item a decision decides too. */
// 2026-11-16 REVIEW (15/11: nous_msg:a6bd8d9a ×8 follow-ups, INBOX turn cost $0.61 → $1.02): an operator message and a plan too.
// format: id-prefix
const FOLLOWED_IDS = /\b(?:nous_decision|review|mailrev|mktpost|mcamp|mktcamp|flmsg|fllead|nous_msg|clipboard):[A-Za-z0-9_-]{6,80}/g;
// 30/11 (request 7561fe8b: 24 follow-ups in 2 h): "request 7561fe8b", nous_msg:7561fe8b and its full id are one request, compared by requestKey.
// format: id-prefix
const REQUEST_WORDS = /\b[Rr]equests? ([0-9a-f]{8})(?![0-9A-Za-z_-])/g;
const followedKey = (id: string) => id.startsWith("nous_msg:") ? requestKey(id) : id;
const followedIds = (note: string) => new Set([...note.match(FOLLOWED_IDS) ?? [], ...[...note.matchAll(REQUEST_WORDS)].map((m) => `nous_msg:${m[1]}`)].map(followedKey));

/** 17/11 REVIEW (16/11: chains rewritten ×22 on nous_msg:b3744e80, ×21, ×11): a note's dates and times, which a rewrite alone changes. */
// format: iso-date
const NOTE_DATES = /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b|\b\d{1,2}:\d{2}(?::\d{2})?Z?\b/g;
export const noteCore = (note: string) => note.replace(NOTE_DATES, " ").replace(/[\s,;:()\-–]+/g, " ").trim().toLowerCase();
// format: id-prefix
const PANE_AT_END = /, pane:[\w-]+\)$/;
// Such notes name requests by short id ("requests 1117b6c0, dee27dc5"); never part of a longer id, a ticket or a sha.
const SHORT_ID = /(?<![0-9A-Za-z_:-])[0-9a-f]{8}(?![0-9A-Za-z_-])/g;
/** The holds a dated wait may keep the push lines quiet on: the operator or a date. */
const QUIET_HOLDS: ReadonlySet<WaitHold | undefined> = new Set(["OPERATOR", "TIME"] as const);
/**
 * 17/11 REVIEW (follow-up churn): the requests and plans (requestKey) an open time follow-up with a future dueAt holds on the operator or a date
 * (its declared waitsOn), and "utilization" when it is declared about it: the push lines leave them out until it fires. Also the
 * requests and plans an open pane or ticket follow-up names.
 */
export function datedHolds(items: readonly NousFollowup[], at: number): Set<string> {
  const held = new Set<string>();
  for (const item of items.filter(isWaiting)) {
    // Step log 30/11 (18 open requests were turn items 252 times, 227 left unmoved): one handed to a pane or waiting on a queue ticket is theirs until that follow-up fires. Never "utilization" (22/11).
    // A time with room and pane is stored as TIME "(about <pane>, pane:…)" (tools.ts, 29/11): until it is due it waits on that pane like a PANE one.
    if (item.status === "OPEN" && (item.trigger.kind !== "TIME" || (Date.parse(item.trigger.dueAt) > at && item.note.includes(ABOUT_PANE) && PANE_AT_END.test(item.note)))) {
      for (const id of [...item.note.match(REQUEST_IDS) ?? [], ...(item.note.match(SHORT_ID) ?? []).map((short) => `nous_msg:${short}`)]) held.add(requestKey(id));
      continue;
    }
    // 22/11 (operator nous_msg:0e499daa, load 15-36 % overnight): the note's own words are no wait; only the declared hold counts.
    if (item.status !== "OPEN" || item.trigger.kind !== "TIME" || Date.parse(item.trigger.dueAt) <= at || !QUIET_HOLDS.has(item.facts?.waitsOn)) continue;
    for (const id of item.note.match(REQUEST_IDS) ?? []) held.add(requestKey(id));
    if (item.facts?.about === "UTILIZATION") held.add("utilization");
  }
  return held;
}

/** 1045: how long after the pane closed at the reboot the server's check fires (the host and its services are back by then). */
const POST_REBOOT_DELAY_MS = 10 * 60_000;

/** Still waiting on its trigger: an OPEN row with an outcome fired, moved nothing and only comes back (repository `leave`), so it holds nothing quiet. */
export const isWaiting = (item: NousFollowup) => item.status === "OPEN" && !item.outcome;
const describe = (trigger: NousFollowupTrigger) => trigger.kind === "TIME" ? `at ${trigger.dueAt}`
  : trigger.kind === "TICKET" ? `when ticket ${trigger.ticketId} ends` : `when ${trigger.paneLabel} finishes`;
const lineOf = (item: NousFollowup) => `[${item.id}] ${item.status} ${describe(item.trigger)}: ${item.note}${item.outcome ? ` (${[item.outcome, item.closedAt].filter(Boolean).join(", ")})` : ""}`;

export function createNousFollowups(deps: NousFollowupsDeps) {
  const now = deps.now ?? Date.now;
  const ticketStatus = deps.ticketStatus ?? ((id: string) => readTicketStatus(id));

  // The row stays OPEN until the turn that saw the line completed (2026-10-21): a restart or a failed turn used to lose it. R22-3 (1/11: the
  // lines of promote 46ed came back in 3-4 turns): a line a turn carries is not noticed again until that turn ends; a dropped one is again.
  const inFlight = new Set<string>();
  // 22/12 (14 of 416 adds in 3 days): a fired row is OPEN until its turn ends, so a new wait that joined it closed with it. Only a row still waiting takes a note.
  const waits = (item: NousFollowup) => isWaiting(item) && !inFlight.has(`${item.ownerUserId}\u0000followup:${item.id}`);
  async function tell(owner: string, key: string, line: string, close: () => Promise<void>, items?: NousTurnItem[]): Promise<boolean> {
    const mark = `${owner}\u0000${key}`;
    if (inFlight.has(mark)) return false;
    inFlight.add(mark);
    await deps.notice(owner, key, line, async () => { inFlight.delete(mark); await close(); }, async () => { inFlight.delete(mark); }, items);
    return true;
  }
  // 9/11 REVIEW: a note names the room its pane was in when it was set; the line says where its panes are now, so no call names a deleted room.
  async function whereNow(item: NousFollowup): Promise<string> {
    const ids = new Set([...(item.trigger.kind === "PANE" ? [item.trigger.paneId] : []), ...(item.note.match(/\bpane:[A-Za-z0-9_-]{4,80}(?![A-Za-z0-9_-])/g) ?? [])]);
    const now = deps.paneWhere ? (await Promise.all([...ids].map((id) => deps.paneWhere!(id).catch(() => null)))).filter(Boolean) : [];
    return now.length ? ` (now: ${now.join("; ")})` : "";
  }
  // Operator 19/12 (APK 0.7.4): fired follow-ups must move their work; named work stays held even when the turn answers in words.
  const fire = async (item: NousFollowup, outcome: string, status: "FIRED" | "CANCELLED" = "FIRED") => {
    const line = `Follow-up you set ${item.createdAt.slice(0, 16)} (${outcome}): ${item.note}${await whereNow(item)} (Checked and nothing left to do: space_nous_followup cancel ${item.id}.)`;
    const refs = [...new Set([...(item.note.match(FOLLOWED_IDS) ?? []), ...(item.note.match(FOLLOWUP_REFS) ?? [])])];
    const must: NousTurnItem = { key: `followup:${item.id}`, kind: "WAIT", line, refs: [item.id, ...refs],
      ...(status === "FIRED" && refs.length ? { always: true } : {}),
      onLeft: async () => {
        inFlight.delete(`${item.ownerUserId}\u0000followup:${item.id}`);
        const back = new Date(now() + LEFT_ITEMS_TTL_MS).toISOString();
        await deps.repository.leave(item.ownerUserId, item.id, back, `${outcome}, no act on it after ${NOUS_ITEM_HOLDS} reminders: raised again ${back.slice(0, 16)}`);
      },
      ...(item.trigger.kind === "PANE" ? { pane: item.trigger.paneId, paneName: item.trigger.paneLabel } : {}) };
    return tell(item.ownerUserId, `followup:${item.id}`, line, async () => { await deps.repository.close(item.ownerUserId, item.id, status, outcome); }, [must]);
  };

  return {
    /** The space_nous_followup tool; `pane` is already resolved to the owner's pane by the caller. */
    async run(owner: string, args: NousFollowupArgs, pane: { paneId: string; paneLabel: string } | null): Promise<{ ok: boolean; refused?: boolean; display: string; result: string }> {
      // Daily Nous errors 14/11 slice 5 (×2 in 7 days "Give exactly one trigger"): every answer here names the argument the next call needs: a refusal.
      const fail = (result: string) => ({ ok: false, refused: true, display: "Follow-up not changed", result });
      if (args.op === "list") {
        // Every open follow-up, then the newest closed ones (operator 2026-10-27: no limit on open follow-ups).
        const items = await deps.repository.list(owner, 40);
        return { ok: true, display: "Read my follow-ups", result: items.length ? items.map(lineOf).join("\n") : "No follow-ups." };
      }
      if (args.op === "cancel") {
        if (!args.followup) return fail("Give the follow-up's id to cancel.");
        const closed = await deps.repository.close(owner, args.followup, "CANCELLED", "Cancelled by Nous");
        if (closed) return { ok: true, display: "Cancelled a follow-up", result: lineOf(closed) };
        // 30 failures in 7 days (review 2026-10-20): the follow-up had already fired or been cancelled, which is what cancel wants.
        const ended = await deps.repository.get(owner, args.followup);
        return ended ? { ok: true, display: "That follow-up already ended", result: `Already ${ended.status.toLowerCase()}: ${lineOf(ended)}` }
          : fail(`No follow-up ${args.followup}: op list shows yours.`);
      }
      if (!args.note) return fail("Give the note: what to do when it fires.");
      const facts: NousFollowupFacts = { ...(args.waitsOn ? { waitsOn: args.waitsOn } : {}), ...(args.about ? { about: args.about } : {}), ...(args.afterReboot ? { afterReboot: true } : {}) };
      const triggers = [args.at !== undefined || args.inMinutes !== undefined, args.ticket !== undefined, pane !== null].filter(Boolean).length;
      if (triggers !== 1 || (args.at !== undefined && args.inMinutes !== undefined)) return fail("Give exactly one trigger: at or inMinutes, ticket, or room and pane.");
      // 17/11 REVIEW (churn): a replacement that only moves its dates or adds "Re-checked" words is the open one; it stays.
      const replaced = args.replaces ? await deps.repository.get(owner, args.replaces) : null;
      if (replaced && waits(replaced) && noteCore(replaced.note) === noteCore(args.note)) return fail(`no change, keep ${replaced.id}: its note differs from this one only in dates, `
        + `and it already waits ${describe(replaced.trigger)}. Nothing was set; when its wait changes, say what changed in the note.`);
      // 21/11 REVIEW: the same guard without `replaces` (an id-less wait such as Utilization's was set again beside the open one each turn): a new
      // time note equal to an open time follow-up's but for dates, or about the same thing (`about`), is that follow-up. shortcut: exact equality of noteCore, a reworded wait still adds; an identical note is left to the wait-reason rules below.
      const core = noteCore(args.note);
      const twin = core && args.ticket === undefined && pane === null
        ? (await deps.repository.list(owner, 0)).find((item) => waits(item) && item.trigger.kind === "TIME" && item.id !== args.replaces && item.note !== args.note
          && (noteCore(item.note) === core || (!!args.about && item.facts?.about === args.about))) : undefined;
      if (twin) return fail(`no change, keep ${twin.id}: it already holds this wait, ${describe(twin.trigger)}, and this one names nothing else. `
        + `Nothing was set; to move its time pass replaces: ${twin.id} with a note that says what changed.`);
      // R44-2 (2/11: four follow-ups for one Temu approval): an open follow-up whose note names the same decision or review is that follow-up.
      // Token audit 21/11 (51 refusals in 3 days, nearly all on a nous_msg, each retried): one operator request sent to several panes waits on
      // each of them, so for a nous_msg only a wait of the same kind is that follow-up (a wake on another pane or a ticket is set at once).
      const named = followedIds(args.note);
      const samePane = (item: NousFollowup) => !!pane && item.trigger.kind === "PANE" && item.trigger.paneId === pane.paneId;
      const sameWait = (item: NousFollowup, id: string) => !id.startsWith("nous_msg:") || samePane(item)
        || (!pane && args.ticket === undefined && item.trigger.kind === "TIME");
      const same = named.size ? (await deps.repository.list(owner, 0)).find((item) => waits(item)
        && [...followedIds(item.note)].some((id) => named.has(id) && sameWait(item, id))) : undefined;
      // 30/11: `replaces` cancelled the old one only when both notes named the same id, so a reworded replacement left both open.
      const retire = async () => { if (replaced?.status === "OPEN" && replaced.id !== same?.id) await deps.repository.close(owner, replaced.id, "CANCELLED", "Replaced by Nous"); };
      if (same && args.replaces === same.id) await deps.repository.close(owner, same.id, "CANCELLED", "Replaced by Nous");
      // The same pane again already wakes Nous: nothing to retry.
      else if (same && samePane(same)) return { ok: true, display: `${same.id} already waits on ${pane!.paneLabel}`, result: `Nothing added: ${same.id} already wakes you when ${pane!.paneLabel} finishes: ${lineOf(same)}` };
      else if (same?.trigger.kind === "TIME" && !pane && args.ticket === undefined) {
        // 12/12 (goal 53bf54b0): 17 of 22 refusals here since 11/12 09:30Z ended the turn with nothing set (a 25-min Skroutz order check whose note
        // also listed request e7865f39 lost to its follow-up due 13:05Z next day), so a time wait on an id joins that one, which fires at the earlier time.
        const due = args.at !== undefined ? Date.parse(args.at) : now() + args.inMinutes! * 60_000;
        if (due <= now()) return fail("The time must be in the future.");
        const core = noteCore(args.note);
        const holds = same.note.split("\n").some((line) => line.trim() === args.note!.trim() || (!!core && noteCore(line) === core));
        if (due >= Date.parse(same.trigger.dueAt)) {
          const joined = holds ? same : await deps.repository.appendNote(owner, same.id, args.note.trim());
          if (joined) {
            await retire();
            return { ok: true, display: `Added to ${same.id}`, result: `${same.id} already waits on this request; ${holds ? "it already holds this note" : "this note joined it"}, `
              + `one line ${describe(joined.trigger)} (the earlier time): ${lineOf(joined)}` };
          }
        } else if (await deps.repository.close(owner, same.id, "CANCELLED", "Joined an earlier follow-up")) {
          await retire();
          const added = await deps.repository.add({ ownerUserId: owner, facts: { ...same.facts, ...facts }, note: holds ? same.note : `${args.note.trim()}\n${same.note}`, trigger: { kind: "TIME", dueAt: new Date(due).toISOString() } });
          return { ok: true, display: `Set a follow-up ${describe(added.trigger)}`, result: `${lineOf(added)} (it holds ${same.id}'s note, which waited until ${same.trigger.dueAt})`,
            ...{ meta: { deferral: { kind: "FOLLOWUP", id: added.id, until: new Date(due).toISOString(), what: added.note, waitsOn: args.waitsOn ?? null } } } };
        }
      }
      if (same && args.replaces !== same.id && !samePane(same)) {
        const id = (same.note.match(FOLLOWED_IDS) ?? []).find((each) => named.has(followedKey(each))) ?? [...followedIds(same.note)].find((each) => named.has(each))!;
        return { ok: false, refused: true, display: `${same.id} already follows ${id}`, result: `${same.id} is already open on ${id}; nothing added. Keep it, or pass replaces: ${same.id} to set this one in its place: ${lineOf(same)}` };
      }
      // R23-4 for tickets, 30/11 for panes (48 of 214 pane follow-ups in 7 days set beside an open one on that pane, e.g. Cody ×3 at 03:16 29/11,
      // each asking its own "save to memory"): a ticket or pane Nous already waits on keeps ONE follow-up; the note joins it.
      const join = async (watching: NousFollowup | undefined, what: string) => {
        if (!watching) return null;
        const joined = watching.note.split("\n").map((line) => line.trim()).includes(args.note!.trim()) ? watching : await deps.repository.appendNote(owner, watching.id, args.note!.trim());
        if (!joined) return null;
        await retire();
        return { ok: true, display: `Added to the follow-up on ${what}`, result: `${what[0]!.toUpperCase()}${what.slice(1)} already has a follow-up; `
          + `${joined === watching ? "it already holds this note" : "this note joined it"}, one line ${describe(joined.trigger)}: ${lineOf(joined)}` };
      };
      const openOn = async (match: (trigger: NousFollowupTrigger) => boolean) => (await deps.repository.list(owner, 0))
        .find((item) => waits(item) && item.id !== args.replaces && match(item.trigger));
      // 1057 (13/11 REVIEW: deferrals that could have run): a time wait whose note names a merge-queue ticket still running fires when that
      // ticket ends instead. shortcut: tickets only; a wait on a pane's or plan's job named in the note still keeps its time.
      const namedTicket = args.ticket || pane ? undefined : args.note.match(TICKET_IN_WORDS)?.[0];
      const namedStatus = namedTicket ? await ticketStatus(namedTicket).catch(() => null) : null;
      const ticket = args.ticket ?? (namedStatus && !ENDED.has(namedStatus) ? namedTicket : undefined);
      const moved = ticket && !args.ticket ? ` Its note names ticket ${ticket}, still ${namedStatus}: it fires when that ticket ends, not at the time given.` : "";
      let trigger: NousFollowupTrigger;
      if (ticket) {
        // R23-4 (1/11 00:00 UTC: four follow-ups on one ticket each asked a promote).
        const joined = await join(await openOn((trigger) => trigger.kind === "TICKET" && trigger.ticketId === ticket), `ticket ${ticket}`);
        if (joined) return { ...joined, result: `${joined.result}${moved}` };
        trigger = { kind: "TICKET", ticketId: ticket };
      } else if (pane) {
        const joined = await join(await openOn((trigger) => trigger.kind === "PANE" && trigger.paneId === pane.paneId), pane.paneLabel);
        if (joined) return joined;
        trigger = { kind: "PANE", ...pane };
      } else {
        const due = args.at !== undefined ? Date.parse(args.at) : now() + args.inMinutes! * 60_000;
        if (due <= now()) return fail("The time must be in the future.");
        // 15/11 REVIEW (nous_followup:51563d56 → e77e225f, "else re-arm 12 h" twice): a time wait held only by a reason, with no
        // declared hold, gets one wait; the same note again after it fired runs now. 2026-11-15 REVIEW 6 (A):
        // so does the same note with its reason unchanged, whatever its hold.
        const reason = args.note.match(WAIT_REASON_TAIL)?.[1]?.trim();
        const base = args.note.replace(WAIT_REASON_TAIL, "").replace(/\s+/g, " ").trim();
        const held = args.waitsOn;
        const again = reason ? (await deps.repository.list(owner, 40)).find((item) => item.status === "FIRED"
          && item.note.replace(WAIT_REASON_TAIL, "").replace(/\s+/g, " ").trim() === base && (!held || item.note.match(WAIT_REASON_TAIL)?.[1]?.trim() === reason)) : undefined;
        if (again) return fail(`${again.id} already waited on this note and fired ${again.closedAt?.slice(0, 16) ?? ""} with nothing new; its reason ("${reason}") `
          + `${held ? "is unchanged" : "declares no hold (waitsOn)"}, so waiting again only re-arms it. Do the check in this turn; to wait again, name what really holds it `
          + "(a date, the operator or a third party, a ticket, a reset), or give room and pane to be woken when that pane finishes. Nothing was set.");
        trigger = { kind: "TIME", dueAt: new Date(due).toISOString() };
      }
      await retire();
      const added = await deps.repository.add({ ownerUserId: owner, note: args.note, trigger, facts });
      const rearm = trigger.kind === "PANE" && args.afterReboot ? ` If ${trigger.paneLabel} closes at the reboot, the server arms this check itself `
        + `${POST_REBOOT_DELAY_MS / 60_000} min later; keep the plan step IN_PROGRESS until it reports.` : "";
      // R22-5: a time follow-up is a deferral the daily REVIEW weighs (tool row meta).
      return { ok: true, display: `Set a follow-up ${describe(trigger)}`, result: `${lineOf(added)}${moved}${rearm}`,
        ...(trigger.kind === "TIME" ? { meta: { deferral: { kind: "FOLLOWUP", id: added.id, until: trigger.dueAt, what: args.note, waitsOn: args.waitsOn ?? null } } } : {}) };
    },

    /** What the owner's dated follow-ups hold now (datedHolds). */
    async held(owner: string): Promise<Set<string>> {
      return datedHolds(await deps.repository.list(owner, 0), now());
    },

    /** Every minute: due times and ended tickets fire. */
    async tick(): Promise<number> {
      let fired = 0;
      const statuses = new Map<string, Promise<DeployQueueTicket["status"] | null>>();
      const cancelled = new Map<string, NousFollowup[]>();
      const ended = new Map<string, { owner: string; ticketId: string; status: string; items: NousFollowup[] }>();
      for (const item of await deps.repository.listOpen()) {
        if (item.trigger.kind === "TIME" && Date.parse(item.trigger.dueAt) <= now() && await fire(item, "time came")) fired += 1;
        if (item.trigger.kind === "TICKET") {
          const { ticketId } = item.trigger;
          if (!statuses.has(ticketId)) statuses.set(ticketId, ticketStatus(ticketId).catch(() => null));
          const status = await statuses.get(ticketId)!;
          const group = `${item.ownerUserId}\u0000${ticketId}`;
          if (status && ENDED.has(status)) ended.set(group, { owner: item.ownerUserId, ticketId, status, items: [...(ended.get(group)?.items ?? []), item] });
        }
        // Queue item 14 (27/10: one waited on a Bruno/Finn that no longer existed): a pane closed before it finished ends its follow-up.
        if (item.trigger.kind === "PANE" && deps.paneOpen && await deps.paneOpen(item.trigger.paneId).catch(() => null) === false) {
          // 1045 (12/11: plan pZwo step 7 "post-boot checks by Hugo", Hugo's pane closed at the reboot and no one checked): a post-reboot check
          // whose pane closed is not cancelled: the server re-arms it as its own time follow-up, which no reboot of a pane closes.
          if (item.facts?.afterReboot) {
            const label = item.trigger.paneLabel;
            await deps.repository.add({ ownerUserId: item.ownerUserId, trigger: { kind: "TIME", dueAt: new Date(now() + POST_REBOOT_DELAY_MS).toISOString() },
              note: `Post-reboot check armed by the server (${label} closed at the reboot): ${item.note}\nRun the check now (a live worker may run it for you) and keep the plan step IN_PROGRESS until it reports.` });
            await deps.repository.close(item.ownerUserId, item.id, "FIRED", `${label} closed at the reboot: re-armed on the server`);
            continue;
          }
          cancelled.set(item.ownerUserId, [...(cancelled.get(item.ownerUserId) ?? []), item]);
        }
      }
      // R22-3: the follow-ups of one ticket fold into ONE line per ticket end (its outcome and every note); the turn that saw it closes them.
      for (const { owner, ticketId, status, items } of ended.values()) {
        const outcome = `ticket ${ticketId} ${status}`;
        const line = items.length === 1 ? `Follow-up you set ${items[0]!.createdAt.slice(0, 16)} (${outcome}): ${items[0]!.note}`
          : `Ticket ${ticketId} ended ${status}: ${items.length} follow-ups you set on it: ${items.map((item) => `${item.createdAt.slice(0, 16)}: ${item.note.replace(/\s+/g, " ")}`).join("; ")}`;
        if (await tell(owner, `followups-ticket:${ticketId}`, line, async () => {
          for (const item of items) await deps.repository.close(owner, item.id, "FIRED", outcome);
        })) fired += items.length;
      }
      // Queue item 40 (28/10 10:48: 17 such lines in one turn): one inbox line per owner names them all; the turn that saw it closes them.
      for (const [owner, items] of cancelled) {
        const label = (item: NousFollowup) => item.trigger.kind === "PANE" ? item.trigger.paneLabel : "a pane";
        const line = items.length === 1 ? `Follow-up you set ${items[0]!.createdAt.slice(0, 16)} (${label(items[0]!)} closed before it finished): ${items[0]!.note}`
          : `${items.length} follow-ups cancelled, their panes closed before they finished: ${items.map((item) => `${label(item)}: ${item.note.replace(/\s+/g, " ")}`).join("; ")}`;
        if (await tell(owner, "followups-cancelled", line, async () => {
          for (const item of items) await deps.repository.close(owner, item.id, "CANCELLED", `${label(item)} closed before it finished`);
        })) fired += items.length;
      }
      return fired;
    },

    /** A pane finished its turn (the room monitor's FINISHED event). */
    async paneFinished(paneId: string): Promise<void> {
      for (const item of await deps.repository.listOpen()) {
        if (item.trigger.kind === "PANE" && item.trigger.paneId === paneId) await fire(item, `${item.trigger.paneLabel} finished`);
      }
    }
  };
}

export type NousFollowups = ReturnType<typeof createNousFollowups>;
