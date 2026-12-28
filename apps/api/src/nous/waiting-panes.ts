import type { BoardPaneInput } from "./pane-board.js";
import { waitsElsewhere } from "./pane-state.js";

/** The space_pane_checked verdicts that keep a pane as it is until their next check. */
export const KEEP_VERDICTS = new Set(["KEEP_OPEN", "WAITING_OPERATOR", "WAITING_DATE", "WAITING_OTHER", "BLOCKED"]);

type LastReport = (owner: string, paneId: string) => Promise<{ status: string; needs?: string | null } | null>;

/**
 * Operator 22/12: of these idle CLI panes, the ones that wait for a deploy, a build or a third party (waitsElsewhere) and so take other work meanwhile:
 * their plan, their delivered commits and their settled ask do not hold them. Nous's own live mark records why a pane stays free, so it is left out.
 */
export async function waitingPanes(owner: string, idle: BoardPaneInput[], lastReport: LastReport | undefined, at: number): Promise<Set<string>> {
  if (!lastReport) return new Set();
  const ids = await Promise.all(idle
    .filter(({ check }) => !(check?.verdict && KEEP_VERDICTS.has(check.verdict) && check.nextCheckAt && Date.parse(check.nextCheckAt) > at))
    .map(async ({ pane }) => waitsElsewhere(await lastReport(owner, pane.id).catch(() => null)) ? [pane.id] : []));
  return new Set(ids.flat());
}

/** The pane without its waiting report, which asks nobody anything. */
export const unasked = (waiting: ReadonlySet<string>, input: BoardPaneInput): BoardPaneInput => waiting.has(input.pane.id) ? { ...input, report: null } : input;
