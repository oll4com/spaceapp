import type { EngineerCopilotPaneMetadata, EngineerEvent, EngineerProject } from "@space/contracts";

/** What /api/panes/:id/engineer-copilot/state answers (apps/api/src/engineer-copilot/routes.ts). */
export interface EngineerCopilotState { metadata: EngineerCopilotPaneMetadata; projects: EngineerProject[]; events: EngineerEvent[] }

/** Workers' questions no ANSWER event names yet. */
export function openQuestions(events: readonly EngineerEvent[]): EngineerEvent[] {
  const answered = new Set(events.filter((event) => event.type === "ANSWER").map((event) => event.payload.questionId));
  return events.filter((event) => event.type === "QUESTION" && !answered.has(event.id));
}

/** The lead's counts: the pane's run pill and the Nous dock's Engineer line read the same statuses. */
export function engineerCounts(projects: readonly EngineerProject[]) {
  const count = (...statuses: string[]) => projects.filter((project) => statuses.includes(project.status)).length;
  return { running: count("LEASED", "RUNNING", "WAITING_QUEUE"), waiting: count("QUEUED", "READY"), held: count("NEEDS_DECISION", "BLOCKED"), blocked: count("BLOCKED") };
}
