import { ENGINEER_CLOSED_STATUSES, type EngineerCopilotPaneMetadata, type EngineerEvent, type EngineerProject, type Pane } from "@space/contracts";

/** What /api/panes/:id/engineer-copilot/state answers (apps/api/src/engineer-copilot/routes.ts). */
export interface EngineerCopilotState { metadata: EngineerCopilotPaneMetadata; enabled?: boolean; projects: EngineerProject[]; events: EngineerEvent[]; /** The open CLI tabs, one per project that runs or waits for an answer. */ tabs?: Pane[]; more?: { events: boolean; finished: boolean } }

/** Workers' questions no ANSWER event names yet, on projects not closed (as Nous reads them in copilot-deps.ts): a DONE project's question waits on no one. */
export function openQuestions(events: readonly EngineerEvent[], projects: readonly EngineerProject[]): EngineerEvent[] {
  const answered = new Set(events.filter((event) => event.type === "ANSWER").map((event) => event.payload.questionId));
  // Finished projects come a page at a time, open ones whole: a question waits only on a project the list holds open.
  const open = new Set(projects.filter((project) => !ENGINEER_CLOSED_STATUSES.includes(project.status)).map((project) => project.id));
  return events.filter((event) => event.type === "QUESTION" && !answered.has(event.id) && (!event.projectId || open.has(event.projectId)));
}

/** The lead's counts: the pane's run pill and the Nous dock's Engineer line read the same statuses. */
export function engineerCounts(projects: readonly EngineerProject[]) {
  const count = (...statuses: string[]) => projects.filter((project) => statuses.includes(project.status)).length;
  return { running: count("LEASED", "RUNNING", "WAITING_QUEUE"), waiting: count("QUEUED", "READY"), held: count("NEEDS_DECISION", "BLOCKED"), blocked: count("BLOCKED") };
}

export type EngineerNeedsYouItem = { kind: "DECISION" | "BLOCKED" | "QUESTION"; id: string; title: string };

/** What "N need you" counts, one item each: held projects (answered on their card) and workers' open questions (answered in Activity). */
export function engineerNeedsYou(projects: readonly EngineerProject[], events: readonly EngineerEvent[]): EngineerNeedsYouItem[] {
  return [
    ...projects.filter((project) => project.status === "NEEDS_DECISION" || project.status === "BLOCKED")
      .map((project) => ({ kind: project.status === "BLOCKED" ? "BLOCKED" as const : "DECISION" as const, id: project.id, title: project.title })),
    ...openQuestions(events, projects).map((question) => ({ kind: "QUESTION" as const, id: question.id, title: question.message }))
  ];
}
