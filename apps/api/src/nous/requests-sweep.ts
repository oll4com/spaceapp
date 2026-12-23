import { NO_PANE, OPEN_REQUESTS } from "../space-lines.js";
import { localDayHour } from "./daily-review.js";
import { durationText } from "./digest.js";
import { quote, sweepSeenKey } from "./requests-waiting.js";
import { nousPace } from "./turbo.js";
import type { NousTurnItem } from "./turn-items.js";

/** C (plan clipboard:ZWJJdBgHm64Z): the requests sweep's cadence and the operator's day it runs in (local hours, end exclusive). */
const SWEEP_HOURS = { from: 9, to: 23 } as const;
/** An open operator request for the sweep: its words, plan, pane (and its state), newest report and the evidence it is finished. */
export interface SweepRequest {
  key: string; messageId: string | null; words: string; plan?: string; pane?: string; paneName?: string;
  paneState?: string | null; paneSince?: string | null; report?: string | null; evidence?: string | null; openedAt: string;
  /** The request's closed pane got request-done's durable "lost its pane" line (note paneGone === pane), so the 30-min sweep skips it. */
  goneTold?: boolean;
  waitsOn?: string | null; // the operator's waiting card or decision its summary names (operatorWaitOf): no sweep or push item until it is answered
}
/** Goal 5acd171d: a request item's left shape, the same in the sweep and the push (their lines differ, so one key kept re-arming the other). */
export const requestShape = (request: SweepRequest) => JSON.stringify([request.key, request.paneName ?? request.pane ?? null, request.paneState ?? null, request.paneSince ?? null, request.report ?? null, request.evidence ?? null]);
export const hhmm = (iso: string) => `${iso.slice(11, 16)} UTC`;

export interface SweepRequests {
  zone(owner: string): Promise<string>; seenAt?(owner: string, metaKey: string): Promise<string | null>;
  open(owner: string): Promise<SweepRequest[]>;
  /** Keeps the Requests tab's In progress count at the operator's 09:00 or 21:00 (once per day and slot, durable). */
  progress(owner: string, day: string, slot: "09:00" | "21:00"): Promise<void>;
}

interface RequestsSweepDeps {
  deps: { requests?: SweepRequests };
  progressKept: Map<string, string>;
  lastSweep: Map<string, number>;
  sweptState: Map<string, { state: string; at: number }>;
  heldBy: (owner: string) => Promise<(...ids: Array<string | null | undefined>) => boolean>;
  warn: (details: Record<string, unknown>, message: string) => void;
}

/** By day (Turbo: always) every `requestSweepMs` the open requests come with their pane's state and evidence; any not visibly moving is a hold-A item (plan ZWJJdBgHm64Z). */
export async function nousRequestsSweep({ deps, progressKept, lastSweep, sweptState, heldBy, warn }: RequestsSweepDeps, owner: string, at: number, turbo: boolean): Promise<{ text: string; items: NousTurnItem[]; state: string } | null> {
  if (!deps.requests) return null;
  const local = localDayHour(at, await deps.requests.zone(owner).catch(() => "UTC"));
  const slot = local.hour >= 21 ? "21:00" : local.hour >= 9 ? "09:00" : null;
  if (slot && progressKept.get(owner) !== `${local.day} ${slot}`) {
    progressKept.set(owner, `${local.day} ${slot}`);
    await deps.requests.progress(owner, local.day, slot).catch((error) => warn({ err: error, owner }, "Nous In progress count failed."));
  }
  const pace = nousPace(turbo); // Turbo sweeps at night too: quiet hours hold no work (nousTurboText).
  if ((!turbo && (local.hour < SWEEP_HOURS.from || local.hour >= SWEEP_HOURS.to)) || at - (lastSweep.get(owner) ?? 0) < pace.requestSweepMs) return null;
  // 21/11 REVIEW (521 INBOX turns/$168: closed-pane requests came back every 8 h): one request-done already told durably (paneGone) is not swept again.
  const open = (await deps.requests.open(owner)).filter((request) => !(request.pane && !request.paneName && request.goneTold));
  if (!open.length) return null;
  // The operator's words are a quote beside the message id (space_open_requests reads each one whole); the pane's report and evidence are whole.
  const lineOf = (request: SweepRequest) => `- [${request.messageId ?? request.key}] «${quote(request.words)}» · open ${durationText(Math.max(0, at - Date.parse(request.openedAt)))}`
    + `${request.plan ? ` · ${request.plan}` : ""} · ${request.paneName ? `${request.paneName} ${request.paneState ?? "state unknown"}${request.paneSince ? ` since ${hhmm(request.paneSince)}` : ""}`
      : request.pane ? `${request.pane} closed or gone` : NO_PANE}${request.report ? ` · newest report ${request.report.replace(/\s+/g, " ")}` : " · no report"}`
    + `${request.evidence ? ` · looks finished: ${request.evidence.replace(/\s+/g, " ")}` : ""}${request.waitsOn ? ` · waits on the operator's ${request.waitsOn}: no act until it is answered` : ""}`;
  const rows = open.map((request) => ({ request, line: lineOf(request) }));
  // Only on a change (5/11): the same requests in the same states come back at most every `sameRequestsMs`; 1/12 stable (9 restarts, a turn each): across API restarts too.
  const state = JSON.stringify(open.map((request) => [request.key, request.paneState, request.paneSince, request.report, request.evidence, request.waitsOn ?? null]));
  const last = sweptState.get(owner) ?? await deps.requests.seenAt?.(owner, sweepSeenKey(state)).then((seen) => seen ? sweptState.set(owner, { state, at: Date.parse(seen) }).get(owner) : undefined, () => undefined);
  if (last?.state === state && at - last.at < pace.sameRequestsMs) return null;
  const held = await heldBy(owner);
  const items: NousTurnItem[] = rows.filter(({ request }) => !request.waitsOn && (request.paneState !== "working" || request.evidence) && (request.evidence || !held(request.messageId, request.plan))).map(({ request, line }) => ({
    key: `request:${request.key}`, kind: "REQUEST", line, shape: requestShape(request), requestKey: request.key, ...(request.evidence ? { finished: true } : {}), ...(request.messageId ? { messageId: request.messageId } : {}),
    ...(request.plan ? { plan: request.plan } : {}), ...(request.pane ? { pane: request.pane } : {}), ...(request.paneName ? { paneName: request.paneName } : {}) }));
  return { items, state, text: [`${OPEN_REQUESTS} (requests sweep by day when one changes, unchanged every ${durationText(pace.sameRequestsMs)}; operator 31/10 22:19 BKK: they move on your own, not only when he asks)`,
    "Each one now, one at a time: checked finished in this turn on its real surface (its evidence, its report, its ticket live where he uses it) → Done with what that check showed "
      + "(space_request_done, or space_open_requests close of that one with verified); its pane idle, waiting, closed or gone → send its next step to a pane naming it (a new pane when its own is busy 3+ min) or record what it waits on "
      + "(space_plan_update waitsOn, space_pane_checked WAITING_*); working → nothing unless its report says it is stuck.",
    ...rows.map(({ line }) => line)].join("\n") };
}
