import { cutAtBoundary, makeNeedsYouAsk, needsOperatorHands, needsYou, NEEDS_YOU_KINDS, NEEDS_YOU_TITLE_MAX, PANE_STATE_NOTICE_KINDS, type NeedsYouBrowserPage, type RoomAgentEvent, type RoomAgentSession, type SpaceNotification } from "@space/contracts";
import type { RoomAgentMonitorRepository } from "@space/db";
import type { SpaceStore } from "@space/runtime";
import { createHeldTab } from "./needs-you-browser-page.js";
import { needsYouAlert } from "./notifications/needs-you-alert.js";
import { roomEventNeed } from "./room-agent-autopilot.js";
import type { NotificationService } from "./notifications/service.js";
import type { CardComplete } from "./notifications/needs-you-writer.js";
import { readRoomQuestion, type RoomQuestion } from "./room-question-reader.js";
import { z } from "zod";
import { NEEDS_YOU } from "./space-lines.js";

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
/** The Room Agent's own opening on an escalated decision. */
const NOUS_LATE = `${NEEDS_YOU}Nous did not answer it within 10 minutes. Answer its question in the pane.`;
const NO_QUESTION = "The pane shows no question any more (answered, closed, or no longer a CLI).";
// Stage 10 (plan clipboard:wPbwNNNHg2q7, stable 13-17/12: 6 of 6 question cards had no why and an English "Needs you:" line under a Greek title): the hold's line is the card's why.
const questionWhy = (decision: string | null | undefined) => decision === NOUS_LATE ? "Nous left this question unanswered for 10 minutes; the pane waits for your answer."
  : (decision?.startsWith(NEEDS_YOU) ? decision.slice(NEEDS_YOU.length) : decision)?.trim() || "Nous is not taking this room's questions now; the pane waits for your answer.";
/**
 * What reaches the operator whatever Nous does: a sign-in only they can do, and a CLI's question Nous left unanswered for 10 minutes
 * (the 24/10 rule sent every question to the operator at once; the operator's goal of 27/10 has Nous look first).
 */
const forOperator = (kind: string, createdAt?: string | null, now = Date.now()) => needsOperatorHands("ROOM_AGENT", kind)
  || (kind === "QUESTION" && now - Date.parse(createdAt ?? "") >= ROOM_QUESTION_HOLD_MS);
/**
 * Operator 19/12 (card 1e9e29cc: a cut sentence, "[ ]" options, "Type something else" as an option): the card is the model's typed reading
 * (`readRoomQuestion`); `roomMenu` keeps each option's menu key in the ask's order for the operator's pick.
 */
export function roomQuestionCard(read: RoomQuestion) {
  const recommended = read.options.find((option) => option.key === read.recommendedKey)?.label;
  const ask = read.options.length ? makeNeedsYouAsk(read.question, { kind: "NOUS" }, read.options.map((option) => option.label), recommended)
    : { ...makeNeedsYouAsk(read.question, { kind: "NOUS" }), answerKind: "text" as const };
  const body = [read.context, read.question, ...read.options.map((option) => `${option.key}. ${option.label}${option.description ? ` — ${option.description}` : ""}`),
    read.multiSelect ? "Several options can be ticked: write your picks in your own words." : null].filter(Boolean).join("\n");
  return { ask, body, roomMenu: { keys: read.options.map((option) => option.key), otherKey: read.otherKey, multiSelect: read.multiSelect } };
}

const roomMenuSchema = z.object({ keys: z.array(z.string()), otherKey: z.string().nullable(), multiSelect: z.boolean() });
/**
 * Operator 17/12 (Jack b7670189, Iris 4ce7c0bc): what Space types for the operator's answer while the card's monitor event is still open (the pane
 * still waits at it): a pick's menu key, or the free-text entry's key before their words; null when a multi-select (Nous ticks those) or no menu.
 */
export function roomQuestionKeys(payload: Record<string, unknown>, ask: { options?: string[] }, option: string | undefined) {
  const menu = roomMenuSchema.safeParse(payload.roomMenu);
  if (!menu.success || menu.data.multiSelect) return { key: null, other: null };
  const options = ask.options ?? [];
  // makeNeedsYouAsk drops duplicate labels: then positions no longer match keys, and nothing is typed.
  const at = option && menu.data.keys.length === options.length ? options.indexOf(option) : -1;
  return { key: at >= 0 ? menu.data.keys[at]! : null, other: option ? null : menu.data.otherKey };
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
  /** A waiting CLI pane's screen; null when there is no CLI pane to answer (none, closed, not a terminal), throws when unreadable. */
  question(event: RoomAgentEvent): Promise<string | null>;
  /** The Room Agent's low-cost model, then the card writer's fallback route (operator 22/12, questions only), which reads that screen as the card's question (`readRoomQuestion`). */
  complete: CardComplete;
  /** What the asking pane works on (its about line, required for a question card) and the browser tab a Vault fence or handoff holds near it. */
  context(event: RoomAgentEvent): Promise<{ about: string | null; browserPage: NeedsYouBrowserPage | null }>;
  log: { warn(details: Record<string, unknown>, message: string): void };
}) {
  const toNous = async (owner: string | null, roomId: string) => Boolean(owner && await deps.nousActive(owner, roomId).catch(() => false));
  const dedupeKeyOf = (event: RoomAgentEvent) => `room-agent-event:${event.eventId}`;
  const raising = (event: RoomAgentEvent, nous: boolean) => !nous && event.severity === "ATTENTION" && (event.status === "OPEN" || event.status === "ESCALATED");
  type Asked = { card: ReturnType<typeof roomQuestionCard>; context: Awaited<ReturnType<typeof deps.context>> & { about: string } };
  /** The question on a pane's screen as the model reads it; null: the pane asks nothing; throws: not readable now (the sweep looks again). */
  async function readQuestion(event: RoomAgentEvent, screen: string): Promise<Asked | null> {
    const context = await deps.context(event);
    // Operator 30/11 00:06: no card without the line saying what it is about.
    if (!context.about) throw new Error("Nothing says what the pane works on.");
    const read = await readRoomQuestion({ screen, about: context.about, task: event.detail, traceId: event.eventId }, deps.complete);
    return read.asks ? { card: roomQuestionCard(read), context: { ...context, about: context.about } } : null;
  }
  async function deliver(event: RoomAgentEvent, owner: string | null, nous: boolean, given?: Asked) {
    let asked: Asked | null = given ?? null;
    if (raising(event, nous) && event.kind === "QUESTION" && !asked) {
      const screen = (await deps.question(event).catch(() => null))?.trim();
      const read = screen ? await readQuestion(event, screen).catch((error: unknown) => error instanceof Error ? error : new Error(String(error))) : null;
      // Operator 21/11 (nous_msg:69c1d2ce): no question card, nor its Telegram notice, without the question to answer; the sweep raises it once read.
      if (!read || read instanceof Error) return deps.log.warn({ eventId: event.eventId, paneId: event.paneId, err: read?.message ?? null }, "Room Agent question not raised: no question read on the pane.");
      asked = read;
    }
    const context = asked?.context ?? null;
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
          title: event.kind === "QUESTION" && context?.about ? cutAtBoundary(context.about, NEEDS_YOU_TITLE_MAX) : event.title, body: (event.kind === "QUESTION" ? [context?.about ? `About: ${context.about}` : null, asked?.card.body, event.decision ? null : event.detail]
            // Operator 3/12 (nous_msg:9fd4c3ed): a usage limit or a pane state is a toast saying what happened, never a "Needs you" ask.
            : !NEEDS_YOU_KINDS.test(event.kind) ? [event.title, event.detail]
            // Operator 30/11 (stable card be997d8d showed only Cody's task): the card's lines say what happened, what it needs and the task.
              : [event.title, event.decision ?? `Needs you: ${roomEventNeed(event.kind)}`, event.detail]).filter(Boolean).join("\n\n"),
          link: { roomId: event.roomId, surface: "room-agent", ...(event.paneId ? { paneId: event.paneId } : {}) }, dedupeKey,
          payload: { eventId: event.eventId, status: event.status, ...(asked ? { ask: asked.card.ask, roomMenu: asked.card.roomMenu, why: questionWhy(event.decision) } : {}),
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
          const screen = await deps.question(event).catch(() => undefined);
          if (screen === undefined) continue;
          const close = async () => {
            const gone = await deps.events.updateEvent(event.eventId, { status: "RESOLVED", decision: NO_QUESTION }, ["OPEN", "ESCALATED"]);
            if (gone) await deliver(gone, owner, false);
          };
          // No CLI pane to answer any more (closed, turned into a browser pane: the monitor skips those): close the event and its card.
          if (!screen?.trim()) { await close(); continue; }
          // Raised already (at once while Nous was off, or by an earlier sweep), whatever the operator did with it since; the model reads each question once.
          if ((await deps.notifications.list(owner, { status: "ALL", dedupeKey: dedupeKeyOf(event), limit: 1 })).length) continue;
          const asked = await readQuestion(event, screen).catch(() => undefined);
          if (asked === undefined) continue;
          if (!asked) { await close(); continue; }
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
