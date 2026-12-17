import { PANE_TYPES, type Pane } from "@space/contracts";
import { isCopilotPaneMode, JOB_APPLY_PREFERRED_RUNTIME_ID } from "../room-pane-commands.js";
import { handoverTarget, hasRoom, withRoomText, type HandoverTarget } from "./quota-handover.js";
import type { NousProviderRoom } from "./tokens.js";

/**
 * Operator 17/12 (03:28Z Nous opened Mail Copilot Iris on Claude with no Claude room; no check ran, a copilot type names no CLI): a copilot
 * starts on Claude Code (room-pane-commands.ts), so with no room there it moves at once to the route with room for its work, as the quota
 * handover would move it later; with none, it does not open.
 */
export interface CopilotOpenPlan { moves: Map<string, HandoverTarget>; refusal: string | null }

export function copilotOpenPlan(types: string[], rooms: NousProviderRoom[]): CopilotOpenPlan {
  const modes = new Map(types.flatMap((type) => { const mode = PANE_TYPES.find((entry) => entry.typeId === type)?.mode; return mode && isCopilotPaneMode(mode) ? [[type, mode] as const] : []; }));
  const claude = rooms.find((room) => room.key === "claude");
  // No provider sample at all: nothing to judge by, the open goes on as before.
  if (!modes.size || !rooms.length || hasRoom(claude)) return { moves: new Map(), refusal: null };
  const moves = new Map<string, HandoverTarget>();
  const none: string[] = [];
  for (const [type, mode] of modes) {
    // 14/12 Emma: the Engineer lead runs only on Opus or Astra (operator 5/12), so its route is the code one.
    const target = handoverTarget(rooms, mode === "ENGINEER_COPILOT", JOB_APPLY_PREFERRED_RUNTIME_ID);
    if (target) moves.set(type, target); else none.push(PANE_TYPES.find((entry) => entry.typeId === type)!.label);
  }
  return { moves, refusal: none.length ? `${none.join(", ")} starts on Claude Code, and ${claude?.name ?? "Claude"} has no room now; no other provider Space routes its work to has room either, so it would only wait. ${withRoomText(rooms)} No pane was opened.` : null };
}

/** Moves the copilots this open made onto their route with room; the open's answer carries a line on each. */
export async function moveOpenedCopilots<T extends { ok: boolean; result: string }>(plan: CopilotOpenPlan, done: T, listPanes: () => Promise<Pane[]>, switchRuntime: ((pane: Pane, runtimeId: string) => Promise<void>) | undefined): Promise<T> {
  if (!plan.moves.size || !done.ok) return done;
  const ids = new Set([...done.result.matchAll(/\((pane:[\w-]+)\)/g)].map((match) => match[1]!));
  const modes = new Map([...plan.moves].map(([type, target]) => [PANE_TYPES.find((entry) => entry.typeId === type)!.mode as string, target]));
  const lines: string[] = [];
  for (const pane of (await listPanes()).filter((entry) => ids.has(entry.id) && modes.has(entry.mode))) {
    const target = modes.get(pane.mode)!;
    const name = pane.paneName ?? pane.title;
    if (!switchRuntime) { lines.push(`${name} starts on Claude Code with no room there; Space's quota handover moves it to ${target.name} when Claude refuses it.`); continue; }
    try { await switchRuntime(pane, target.runtimeId); lines.push(`${name} started on ${target.name} (${target.runtimeId}): Claude has no room now.`); }
    catch (error) { lines.push(`${name} could not move to ${target.name} (${error instanceof Error ? error.message : String(error)}); Space's quota handover moves it when Claude refuses it.`); }
  }
  return lines.length ? { ...done, result: `${done.result}\n${lines.join(" ")}` } : done;
}

/** Space Control panes.open cannot switch the copilot it opens, so with no Claude room it goes through space_open_panes, which does. */
export function controlOpenHold(plan: CopilotOpenPlan): string | null {
  const target = [...plan.moves.values()][0];
  return plan.refusal ?? (target ? `${[...plan.moves.keys()].join(", ")} would start on Claude Code, which has no room now. Open it with space_open_panes, which starts it on ${target.name}. Nothing was done.` : null);
}
