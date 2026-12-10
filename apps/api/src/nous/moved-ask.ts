import type { NousToolDeps } from "./tool-deps.js";
import { paneIdIn } from "./tool-guards.js";
import { clipText } from "./tool-definitions.js";

type Report = { status: string; at: string; summary: string; id?: string };
const CARRIES = new Set(["STARTED", "PROGRESS", "DONE"]);

/** engproj:TIychXEfxk_P (8/12 notification:eafd7da6, Dino's AWS MFA ask done by Alex): the other pane `text` names carries this pane's work, proven by its started/progress/done report (`reportId`, else its newest). Null: not proven. */
export async function movedTo(deps: Pick<NousToolDeps, "findReport" | "paneLastReport">, owner: string, fromPaneId: string | null, text: string | undefined, reportId?: string): Promise<{ paneId: string; report: Report } | null> {
  const paneId = paneIdIn(text ?? "");
  if (!paneId || paneId === fromPaneId) return null;
  const report: Report | null = reportId ? await deps.findReport?.(owner, reportId, { paneId, planId: null }).catch(() => null) ?? null
    : await deps.paneLastReport?.(owner, paneId).catch(() => null) ?? null;
  return report && CARRIES.has(report.status) ? { paneId, report } : null;
}

export const MOVED_HINT = " If its work moved to another pane, name that pane (pane:<id>) in `reason` and its started, progress or done report in `report`: that closes even a code or sign-in ask.";
export const movedNote = (moved: Awaited<ReturnType<typeof movedTo>>) => moved
  ? ` Its work is on ${moved.paneId} (${moved.report.status} ${moved.report.at}: ${clipText(moved.report.summary, 120)}); close its pane with space_close_pane and moved "${moved.paneId}".` : "";
