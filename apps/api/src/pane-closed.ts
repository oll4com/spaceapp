import type { ClipboardItem } from "@space/contracts";
import { SpaceConflictError, type SpaceStore } from "@space/runtime";
import { openRequestsOf } from "./nous/request-done.js";

/** Φ1.4 (operator 19/12, plan clipboard:eGnPLOrIPPAU): what a pane owns, and what each kind becomes when the pane closes. */
export const PANE_WORK_KINDS = ["CARD", "REQUEST", "PLAN_STEP", "REVIEW"] as const;
export type PaneWorkKind = (typeof PANE_WORK_KINDS)[number];
export const PANE_WORK_ENDS = ["CLOSED_WITH_PANE", "MOVED_TO_NOUS"] as const;
export type PaneWorkEnd = (typeof PANE_WORK_ENDS)[number];
/** The transition table: the open status each kind leaves and the status it takes; nothing a closed pane owned stays in `from`. */
export const PANE_CLOSE_TRANSITIONS = {
  // Its ask moves to its plan's or room's Nous item (plan-needs-you.ts `carry`); a Room Agent card closes there with its pane.
  CARD: { from: "WAITING", to: "MOVED", end: "MOVED_TO_NOUS" },
  // The request stays Nous's; its "lost its pane" line (request-done.ts R21-5) brings it back to Nous to reassign or close.
  REQUEST: { from: "OPEN", to: "OPEN", end: "MOVED_TO_NOUS" },
  // Nobody works on it any more: the next pane (or the reopened one) starts it again (bindReportedPlan).
  PLAN_STEP: { from: "IN_PROGRESS", to: "PENDING", end: "MOVED_TO_NOUS" },
  // A mail review the pane asked for still waits on the operator in Mail Copilot (the draft stays valid); its outcome goes to Nous, told once.
  REVIEW: { from: "REQUESTED", to: "REQUESTED", end: "MOVED_TO_NOUS" }
} as const satisfies Record<PaneWorkKind, { from: string; to: string; end: PaneWorkEnd }>;

export interface PaneWorkMove { kind: PaneWorkKind; ref: string; from: string; to: string; end: PaneWorkEnd; count?: number }

export interface PaneClosedDeps {
  store: Pick<SpaceStore, "listClipboardItems" | "updateClipboardItemProgress" | "recordAuditEvent">;
  /** The owner's Nous notes (open requests); null while Nous is not registered. */
  notes(owner: string): Promise<Array<{ key: string; text: string }>> | null;
  log: { warn(meta: Record<string, unknown>, message: string): void };
  /** Undecided mail review ids the pane asked for (payload.askerPaneId); none without Mail Copilot. */
  reviews?(owner: string, paneId: string): Promise<string[]>;
  /** A line in the owner's Nous inbox; undefined while Nous is not registered. */
  notice?(owner: string, key: string, line: string): Promise<void> | undefined;
}

const move = (kind: PaneWorkKind, ref: string, count?: number): PaneWorkMove => ({ kind, ref, ...PANE_CLOSE_TRANSITIONS[kind], ...(count === undefined ? {} : { count }) });

/** The one place a closed pane's work ends: called once per close after its cards moved, it moves the rest and writes one `pane.work.closed` audit row. */
export function createOnPaneClosed(deps: PaneClosedDeps) {
  const openPlans = async (owner: string) => {
    const out: ClipboardItem[] = [];
    for (let page = 1; ; page += 1) {
      const result = await Promise.resolve(deps.store.listClipboardItems(owner, { source: "PLAN", includeCompleted: false, page, pageSize: 100 }));
      out.push(...result.items);
      if (!result.items.length || out.length >= result.total) return out;
    }
  };
  const planSteps = async (owner: string, paneId: string): Promise<PaneWorkMove[]> => {
    const moves: PaneWorkMove[] = [];
    for (const plan of (await openPlans(owner)).filter((item) => item.paneId === paneId)) {
      for (const step of (plan.steps ?? []).filter((entry) => entry.status === PANE_CLOSE_TRANSITIONS.PLAN_STEP.from)) {
        try {
          await deps.store.updateClipboardItemProgress(owner, plan.id, { stepUpdate: { stepIdOrOrder: step.order, status: PANE_CLOSE_TRANSITIONS.PLAN_STEP.to } });
        } catch (error) {
          if (error instanceof SpaceConflictError) break; // a managed plan's progress belongs to its execution (as in bindReportedPlan)
          throw error;
        }
        moves.push(move("PLAN_STEP", `${plan.id}#${step.order}`));
      }
    }
    return moves;
  };
  const requests = async (owner: string, paneId: string): Promise<PaneWorkMove[]> =>
    openRequestsOf(await deps.notes(owner) ?? []).filter((entry) => entry.pane === paneId).map((entry) => move("REQUEST", entry.key));

  const reviews = async (owner: string, paneId: string): Promise<PaneWorkMove[]> => {
    const ids = await deps.reviews?.(owner, paneId) ?? [];
    if (ids.length) await deps.notice?.(owner, `pane-closed-reviews:${paneId}`, `Pane ${paneId} closed while mail reviews it asked for still wait on the operator in Mail Copilot (${ids.join(", ")}). `
      + "Their outcome is yours now: once decided, finish or reassign the work the pane sent them for.");
    return ids.map((id) => move("REVIEW", id));
  };

  return async (input: { owner: string; roomId: string | null; paneId: string; cards: number }): Promise<PaneWorkMove[]> => {
    const moves: PaneWorkMove[] = input.cards ? [move("CARD", input.paneId, input.cards)] : [];
    // One kind failing never stops the others; what failed stays as it was and is logged.
    for (const [kind, run] of [["PLAN_STEP", planSteps], ["REQUEST", requests], ["REVIEW", reviews]] as const) {
      try { moves.push(...await run(input.owner, input.paneId)); } catch (error) { deps.log.warn({ err: error, paneId: input.paneId, kind }, "A closed pane's work could not move."); }
    }
    if (moves.length) {
      await Promise.resolve(deps.store.recordAuditEvent?.({ actorUserId: null, traceId: `pane-closed:${input.paneId}`, action: "pane.work.closed", targetType: "pane", targetId: input.paneId,
        metadata: { roomId: input.roomId, code: "PANE_CLOSED", moves } })).catch((error: unknown) => deps.log.warn({ err: error, paneId: input.paneId }, "A closed pane's work audit row could not be written."));
    }
    return moves;
  };
}
export type OnPaneClosed = ReturnType<typeof createOnPaneClosed>;
/** Φ1.4: a pane's whole close chain (cards carried, then onPaneClosed), filled by browser-handoff.ts; room delete awaits it per open pane. */
export type ClosePaneWorkRef = { current: ((roomId: string, paneId: string) => Promise<void>) | null };
