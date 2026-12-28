import { createHash } from "node:crypto";
import type { NousPaneWatchRepository, NousPaneWatchRow } from "@space/db";
import { nextPlanStep } from "./digest.js";
import type { BoardPaneInput } from "./pane-board.js";

// Pane Watch steps 1-3 (plan clipboard:JDehxybeEgwv): what changed on each open pane since Space last looked, kept per part,
// with each change logged (audit pane.watch.change), so Nous skips a pane unchanged since its own last check.
const hash = (value: unknown) => createHash("sha1").update(JSON.stringify(value ?? null)).digest("hex").slice(0, 12);

/** A short hash per part; a HEARTBEAT report keeps the report part it had (a heartbeat is not a change). */
export function paneParts(input: BoardPaneInput, previous?: Record<string, string>): Record<string, string> {
  return {
    report: input.report?.status === "HEARTBEAT" && previous?.report ? previous.report : hash(input.report ? [input.report.id, input.report.status] : null),
    state: input.state,
    status: input.pane.status,
    cards: hash(input.notifications.map((item) => `${item.id}:${item.status}:${item.updatedAt}`).sort()),
    decisions: hash(input.decisions.map((decision) => decision.id).sort()),
    copilot: hash(input.copilotItems.map((item) => `${item.copilot}:${item.kind}:${item.id}`).sort()),
    plan: hash(input.plan ? [input.plan.id, input.plan.progressPercentage, nextPlanStep(input.plan)] : null),
    work: hash([input.waitingWork, input.briefsWaiting ?? null])
  };
}

/** Changed since Nous's last check of the pane (nous_pane_checks.checkedAt), or its own next check is due; true without a check. */
export function changedSinceCheck(row: NousPaneWatchRow | undefined, check: BoardPaneInput["check"], at: number): boolean {
  if (!row || !check) return true;
  if (check.nextCheckAt && Date.parse(check.nextCheckAt) <= at) return true;
  return Date.parse(row.changedAt) > Date.parse(check.checkedAt);
}

export interface PaneChangeLogDeps {
  repository: NousPaneWatchRepository;
  audit(owner: string, row: NousPaneWatchRow, input: BoardPaneInput): Promise<void>;
  log?: { warn(details: Record<string, unknown>, message: string): void };
}

export function createPaneChangeLog(deps: PaneChangeLogDeps) {
  const cache = new Map<string, Map<string, NousPaneWatchRow>>();
  return {
    /** Compares each open pane with its last row; a change bumps the version, saves the row and logs it. Returns every pane's row. */
    async observe(owner: string, inputs: BoardPaneInput[], at: number): Promise<Map<string, NousPaneWatchRow>> {
      let rows = cache.get(owner);
      if (!rows) { rows = new Map((await deps.repository.list(owner)).map((row) => [row.paneId, row])); cache.set(owner, rows); }
      const stamp = new Date(at).toISOString();
      for (const input of inputs) {
        const last = rows.get(input.pane.id), parts = paneParts(input, last?.parts);
        const changed = last ? Object.keys(parts).filter((key) => parts[key] !== last.parts[key]) : ["new"];
        if (!changed.length) continue;
        const row: NousPaneWatchRow = { paneId: input.pane.id, roomId: input.pane.roomId, parts, version: (last?.version ?? 0) + 1, changedAt: stamp, changed };
        rows.set(row.paneId, row);
        // A failed write or log line never stops the tick: the next tick compares with the cached row and the change stays logged once.
        try { await deps.repository.save(owner, row); await deps.audit(owner, row, input); }
        catch (error) { deps.log?.warn({ err: error, paneId: row.paneId }, "Pane Watch could not record a pane change."); }
      }
      return rows;
    }
  };
}
export type PaneChangeLog = ReturnType<typeof createPaneChangeLog>;
