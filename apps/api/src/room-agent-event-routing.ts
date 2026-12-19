import { cutAtBoundary, makeNeedsYouAsk, needsOperatorHands, needsYou, NEEDS_YOU_KINDS, NEEDS_YOU_TITLE_MAX, PANE_STATE_NOTICE_KINDS, type NeedsYouBrowserPage, type RoomAgentEvent, type RoomAgentSession, type SpaceNotification } from "@space/contracts";
import type { RoomAgentMonitorRepository } from "@space/db";
import type { SpaceStore } from "@space/runtime";
import { createHeldTab } from "./needs-you-browser-page.js";
import { needsYouAlert } from "./notifications/needs-you-alert.js";
import { roomEventNeed } from "./room-agent-autopilot.js";
import type { NotificationService } from "./notifications/service.js";

/**
 * Where a Room Agent monitor event goes besides the room's feed (plan clipboard:xEQOrVRQgeAn). While the room owner's Nous
 * works on their behalf (its job runs on this instance, "Work on my behalf" is on, its model is not paused), every event is
 * Nous's alone: no Telegram notice, no notification, and the feed shows it as sent to Nous instead of new. Otherwise
 * events that need the operator raise an ATTENTION notification (badges, toast, desktop) and ESCALATED ones a Telegram notice.
 */
/** How long a CLI's "Question for you" waits for Nous before it is the operator's (goal ee5a573e, plan clipboard:6HB4dTuxRUyr). */
export const ROOM_QUESTION_HOLD_MS = 10 * 60_000;
/** How long a usage-limit toast is news: older events are replays left for Nous (3/12 05:52Z 24 and 6/12 12:21Z 54 days-old limits raised at once when Nous stopped taking the room). */
export const PANE_STATE_NOTICE_FRESH_MS = 10 * 60_000;
const NOUS_LATE = "Needs you: Nous did not answer it within 10 minutes. Answer its question in the pane.";
const NO_QUESTION = "The pane shows no question any more (answered, closed, or no longer a CLI).";
// Stage 10 (plan clipboard:wPbwNNNHg2q7, stable 13-17/12: 6 of 6 question cards had no why and an English "Needs you:" line under a Greek title): the hold's line is the card's why.
const questionWhy = (decision: string | null | undefined) => decision === NOUS_LATE ? "Nous left this question unanswered for 10 minutes; the pane waits for your answer."
  : decision?.replace(/^Needs you:?\s*/i, "").trim() || "Nous is not taking this room's questions now; the pane waits for your answer.";
/**
 * What reaches the operator whatever Nous does: a sign-in only they can do, and a CLI's question Nous left unanswered for 10 minutes
 * (the 24/10 rule sent every question to the operator at once; the operator's goal of 27/10 has Nous look first).
 */
const forOperator = (kind: string, createdAt?: string | null, now = Date.now()) => needsOperatorHands("ROOM_AGENT", kind)
  || (kind === "QUESTION" && now - Date.parse(createdAt ?? "") >= ROOM_QUESTION_HOLD_MS);
function roomMenu(asked: string) {
  const lines = asked.split("\n");
  const first = lines.findIndex((line) => /^\d{1,2}\.\s/.test(line));
  const question = (first < 0 ? lines : lines.slice(0, first)).join(" ").trim() || asked;
  // Claude Code's own extras under every menu are no answers of the operator's (17/12 card b7670189 offered "Type something else").
  const all = (first < 0 ? [] : lines.slice(first)).map((line) => /^(\d{1,2})\.\s+(.+?)(?:\s+—\s.*)?$/.exec(line))
    .map((match) => ({ key: match?.[1] ?? "", text: match?.[2]?.trim() ?? "" }));
  const keyed = all.filter(({ text }) => text && !/^(?:type something(?: else)?|chat about this)\.?$/i.test(text));
  return { question, keyed, other: all.find(({ text }) => /^type something(?: else)?\.?$/i.test(text))?.key ?? null };
}
/**
 * Operator 30/11 00:06 («δεν καταλαβαίνω τι θέλει … δεν έχει λεπτομέρειες»): a question card states the question itself, its menu as options (the
 * "(Recommended)" one marked) and, with no menu, a typed answer; the screen's whole text stays in the body under the about line.
 */
export function roomQuestionAsk(asked: string) {
  const { question, keyed } = roomMenu(asked);
  const items = keyed.map(({ text }) => text);
  const recommended = items.find((option) => /\(recommended\)/i.test(option))?.replace(/\s*\(recommended\)/i, "");
  const options = items.map((option) => option.replace(/\s*\(recommended\)/i, ""));
  return options.length ? makeNeedsYouAsk(question, { kind: "NOUS" }, options, recommended) : { ...makeNeedsYouAsk(question, { kind: "NOUS" }), answerKind: "text" as const };
}

/**
 * Operator 17/12 (Jack, card b7670189): an option picked on a question card is the key to type while the pane's screen (`asked`) still asks the
 * card's question with the same options; null when the screen moved on or its menu cannot be matched one to one.
 */
export function roomQuestionPick(asked: string, ask: { question: string; options?: string[] }, option: string): string | null {
  const now = roomQuestionAsk(asked);
  const { keyed } = roomMenu(asked);
  const options = "options" in now ? now.options ?? [] : [];
  const at = options.indexOf(option);
  if (now.question !== ask.question || options.join("\n") !== (ask.options ?? []).join("\n") || keyed.length !== options.length || at < 0) return null;
  return keyed[at]!.key;
}

/** Operator 17/12 (Iris, card 4ce7c0bc): their own words on the card go into the menu's "Type something" entry; its key while the screen still asks it. */
export function roomQuestionOther(asked: string, ask: { question: string; options?: string[] }): string | null {
  const now = roomQuestionAsk(asked);
  const options = "options" in now ? now.options ?? [] : [];
  return now.question === ask.question && options.join("\n") === (ask.options ?? []).join("\n") ? roomMenu(asked).other : null;
}

/** A question card's about line (the pane's name and task) and the browser tab a Vault fence or handoff holds near the pane (createHeldTab). */
export function createRoomQuestionContext(store: Parameters<typeof createHeldTab>[0]["store"] & Pick<SpaceStore, "getPane">, roomOwner: (roomId: string) => Promise<string | null>) {
  const heldTab = createHeldTab({ store });
  return async (event: RoomAgentEvent) => {
    const pane = event.paneId ? await Promise.resolve(store.getPane(event.paneId)).catch(() => null) : null;
    const owner = pane ? await roomOwner(pane.roomId) : null;
    return { about: pane ? `${pane.paneName ? `${pane.paneName} works on` : "The pane"} "${pane.title}"` : null,
      browserPage: pane && owner ? await heldTab(owner, pane).catch(() => null) : null };
  };
}

export function createRoomAgentEventRouting(deps: {
  roomOwner(roomId: string): Promise<string | null>;
  /** DEV3D-007: false for a room the operator keeps Nous out of, so its events reach them at once. */
  nousActive(owner: string, roomId: string): Promise<boolean>;
  notifications: Pick<NotificationService, "raise" | "resolve" | "list"> & Partial<Pick<NotificationService, "quiet">>;
  telegram: { enqueueTelegramNotice(event: RoomAgentEvent, from?: string): Promise<unknown> };
  events: Pick<RoomAgentMonitorRepository, "listEvents" | "updateEvent">;
  /** A waiting pane's question and its options as its screen shows them (operator 21/11: the card must carry the question to answer it from the phone); null when it shows none, throws when unreadable. */
  question(event: RoomAgentEvent): Promise<string | null>;
  /** What the asking pane works on (its about line, required for a question card) and the browser tab a Vault fence or handoff holds near it. */
  context(event: RoomAgentEvent): Promise<{ about: string | null; browserPage: NeedsYouBrowserPage | null }>;
  log: { warn(details: Record<string, unknown>, message: string): void };
}) {
  const toNous = async (owner: string | null, roomId: string) => Boolean(owner && await deps.nousActive(owner, roomId).catch(() => false));
  const dedupeKeyOf = (event: RoomAgentEvent) => `room-agent-event:${event.eventId}`;
  const raising = (event: RoomAgentEvent, nous: boolean) => !nous && event.severity === "ATTENTION" && (event.status === "OPEN" || event.status === "ESCALATED");
  /** The pane's question as its screen shows it; null for a browser pane, a closed pane, a turn that ended or an unreadable screen (nothing to answer). */
  const questionOf = async (event: RoomAgentEvent) => (await deps.question(event).catch(() => null))?.trim() || null;
  async function deliver(event: RoomAgentEvent, owner: string | null, nous: boolean, asked?: string | null) {
    let context: Awaited<ReturnType<typeof deps.context>> | null = null;
    if (raising(event, nous) && event.kind === "QUESTION") {
      asked = asked === undefined ? await questionOf(event) : asked;
      // Operator 21/11 (nous_msg:69c1d2ce): no question card, nor its Telegram notice, without the question to answer.
      if (!asked) return deps.log.warn({ eventId: event.eventId, paneId: event.paneId }, "Room Agent question not raised: the pane shows no question.");
      // Operator 30/11 00:06: nor without the line saying what it is about.
      context = await deps.context(event).catch(() => null);
      if (!context?.about) return deps.log.warn({ eventId: event.eventId, paneId: event.paneId }, "Room Agent question not raised: nothing says what the pane works on.");
    }
    // What needs the operator also goes to Telegram when the integration is on (one message per event).
    // The owner's night (operator 31/10): no Telegram notice; the notification below waits for the morning batch.
    const noticed = event.status === "ESCALATED" && !nous && !(owner && await deps.notifications.quiet?.(owner).catch(() => false));
    // NEEDSYOU-006: a notice for a needs-you card says its subject, From and question as the card's own alert does (stage 9), else the event's lines.
    // shortcut: English alert text (the card's translation comes later and the operator's language is not at hand here), upgrade when routing gets it.
    const notice = async (card: SpaceNotification | null) => {
      if (!noticed) return;
      const alert = card && needsYou(card) ? needsYouAlert(card, "en") : null;
      await (alert ? deps.telegram.enqueueTelegramNotice({ ...event, title: alert.subject, decision: null, detail: [alert.question, alert.body].filter(Boolean).join("\n\n") }, alert.from)
        : deps.telegram.enqueueTelegramNotice(event)).catch((error) => deps.log.warn({ err: error, eventId: event.eventId }, "Room Agent Telegram notice failed."));
    };
    if (!owner) return notice(null);
    const dedupeKey = dedupeKeyOf(event);
    void (async () => {
      let card: SpaceNotification | null = null;
      if (event.severity === "ATTENTION" && (event.status === "OPEN" || event.status === "ESCALATED")) {
        if (!nous && !(PANE_STATE_NOTICE_KINDS.test(event.kind) && Date.now() - Date.parse(event.createdAt) > PANE_STATE_NOTICE_FRESH_MS)) card = await deps.notifications.raise({ ownerUserId: owner, roomId: event.roomId, paneId: event.paneId, source: "ROOM_AGENT", kind: event.kind, severity: "ATTENTION",
          // 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): a question is titled by what the pane works on, not "<name> has a question for you".
          title: event.kind === "QUESTION" && context?.about ? cutAtBoundary(context.about, NEEDS_YOU_TITLE_MAX) : event.title, body: (event.kind === "QUESTION" ? [context?.about ? `About: ${context.about}` : null, asked, event.decision ? null : event.detail]
            // Operator 3/12 (nous_msg:9fd4c3ed): a usage limit or a pane state is a toast saying what happened, never a "Needs you" ask.
            : !NEEDS_YOU_KINDS.test(event.kind) ? [event.title, event.detail]
            // Operator 30/11 (stable card be997d8d showed only Cody's task): the card's lines say what happened, what it needs and the task.
              : [event.title, event.decision ?? `Needs you: ${roomEventNeed(event.kind)}`, event.detail]).filter(Boolean).join("\n\n"),
          link: { roomId: event.roomId, surface: "room-agent", ...(event.paneId ? { paneId: event.paneId } : {}) }, dedupeKey,
          payload: { eventId: event.eventId, status: event.status, ...(asked && context ? { ask: roomQuestionAsk(asked), why: questionWhy(event.decision) } : {}),
            ...(context?.browserPage ? { browserPage: context.browserPage } : {}) }, telegram: false })
            .catch((error: unknown) => { deps.log.warn({ err: error, eventId: event.eventId }, "Room Agent notification failed."); return null; });
      } else if (event.status !== "OPEN") {
        await deps.notifications.resolve(owner, dedupeKey, `the room agent marked it ${event.status.toLowerCase()}`);
      }
      await notice(card);
    })().catch((error: unknown) => deps.log.warn({ err: error, eventId: event.eventId }, "Room Agent notification failed."));
  }
  return {
    /** Whether the owner's Nous takes this room's monitor events right now; when it stops they surface again. */
    sentToNous: async (roomId: string) => toNous(await deps.roomOwner(roomId), roomId),
    async route(event: RoomAgentEvent): Promise<void> {
      const owner = await deps.roomOwner(event.roomId);
      // A sign-in only the operator can do still reaches them at once, Nous or not.
      await deliver(event, owner, !forOperator(event.kind, event.createdAt) && await toNous(owner, event.roomId));
    },
    /** The monitor's 30 s attention sweep: a question still waiting after its hold reaches the operator once, Nous on or off since. */
    async sweep(roomIds: string[]): Promise<void> {
      for (const roomId of roomIds) {
        for (const event of await deps.events.listEvents(roomId, { statuses: ["OPEN", "ESCALATED"] })) {
          if (event.severity !== "ATTENTION" || event.kind !== "QUESTION" || !forOperator(event.kind, event.createdAt)) continue;
          const owner = await deps.roomOwner(roomId);
          if (!owner) continue;
          // A failed read is not an answer: the event waits for the next sweep.
          const asked = await deps.question(event).catch(() => undefined);
          if (asked === undefined) continue;
          // The pane shows no question any more (answered, closed, turned into a browser pane: the monitor skips those): close the event and its card.
          if (!asked?.trim()) {
            const gone = await deps.events.updateEvent(event.eventId, { status: "RESOLVED", decision: NO_QUESTION }, ["OPEN", "ESCALATED"]);
            if (gone) await deliver(gone, owner, false);
            continue;
          }
          // Raised already (at once while Nous was off, or by an earlier sweep), whatever the operator did with it since.
          if ((await deps.notifications.list(owner, { status: "ALL", dedupeKey: dedupeKeyOf(event), limit: 1 })).length) continue;
          const late = await deps.events.updateEvent(event.eventId, { status: "ESCALATED", decision: NOUS_LATE }, ["OPEN", "ESCALATED"]);
          if (late) await deliver(late, owner, false, asked);
        }
      }
    }
  };
}
export type RoomAgentEventRouting = ReturnType<typeof createRoomAgentEventRouting>;

/** Operator 3/12 (nous_msg:9fd4c3ed, 27 usage-limit cards closed by hand): at start, every usage-limit card still waiting from before is resolved. */
export async function settlePaneStateNotices(notifications: Pick<NotificationService, "unresolvedBySource" | "resolve">): Promise<number> {
  let resolved = 0;
  for (const card of await notifications.unresolvedBySource("ROOM_AGENT")) {
    if (!card.dedupeKey || !PANE_STATE_NOTICE_KINDS.test(card.kind)) continue;
    resolved += await notifications.resolve(card.ownerUserId, card.dedupeKey, "A usage limit is a notification only, never a Needs you card (operator 3/12).");
  }
  return resolved;
}

// Events still waiting are Nous's while it works on the owner's behalf: the feed shows them sent to Nous, not new.
type FeedMessage = RoomAgentSession["messages"][number];
const waiting = ({ meta, createdAt }: FeedMessage) => meta?.type === "MONITOR_EVENT" && (meta.status === "OPEN" || meta.status === "ESCALATED")
  && !forOperator(String(meta.eventKind ?? ""), createdAt);
export const hasWaitingEvents = (session: RoomAgentSession) => session.messages.some(waiting);
export function markSentToNous(session: RoomAgentSession): RoomAgentSession {
  return { ...session, messages: session.messages.map((message) => waiting(message) ? { ...message, meta: { ...message.meta, sentToNous: true } } : message) };
}

export async function roomsSentToNous(roomIds: string[], sentToNous: ((roomId: string) => Promise<boolean>) | undefined): Promise<Set<string>> {
  if (!sentToNous) return new Set();
  return new Set((await Promise.all(roomIds.map(async (roomId) => (await sentToNous(roomId)) ? roomId : null))).filter((roomId): roomId is string => roomId !== null));
}

/** In rooms whose owner's Nous takes the events only what needs the operator (a sign-in, a question past its hold) still counts and is announced. */
export function withoutNousRooms(counts: Record<string, number>, latest: RoomAgentEvent[], toNous: Set<string>, handsCounts: Record<string, number> = {}) {
  return {
    counts: Object.fromEntries(Object.entries(counts).map(([roomId, count]): [string, number] => [roomId, toNous.has(roomId) ? handsCounts[roomId] ?? 0 : count]).filter(([, count]) => count > 0)),
    latest: latest.filter((event) => !toNous.has(event.roomId) || forOperator(event.kind, event.createdAt))
  };
}

/** Waiting attention events that need the operator, per room (a few rooms at most: only those sent to Nous). */
export async function handsCountsIn(rooms: Set<string>, listEvents: (roomId: string, options: { statuses: Array<"OPEN" | "ESCALATED"> }) => Promise<RoomAgentEvent[]>) {
  return Object.fromEntries(await Promise.all([...rooms].map(async (roomId): Promise<[string, number]> =>
    [roomId, (await listEvents(roomId, { statuses: ["OPEN", "ESCALATED"] })).filter((event) => event.severity === "ATTENTION" && forOperator(event.kind, event.createdAt)).length])));
}
