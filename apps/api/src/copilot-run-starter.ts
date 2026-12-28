import type { FastifyRequest } from "fastify";
import { copilotRunStarterSchema, type CopilotRunStart, type CopilotRunStarter } from "@space/contracts";
import { spaceControlInvokeHeader } from "./space-control-token.js";

/** Operator 19/12: who pressed Start on a copilot run route, from the request's typed marks (as `requestPaneEndActor`). */
export const requestRunStarter = (request: FastifyRequest): CopilotRunStarter =>
  request.sessionPrincipal || request.user?.brokerScope ? "AGENT" : request.headers[spaceControlInvokeHeader] === undefined ? "OPERATOR" : "SPACE_CONTROL";

interface StartEvent { runId: string | null; payload: Record<string, unknown>; createdAt: string }

/** The active run's latest RUN_STARTED/RUN_RESUMED event as the header's "started by"; null for events written before 19/12. */
/** A RUN_STARTED/RUN_RESUMED event's typed starter; null for events written before 19/12. */
export function runStartOf(event: Omit<StartEvent, "runId"> | undefined): CopilotRunStart | null {
  const by = copilotRunStarterSchema.safeParse(event?.payload.startedBy);
  return event && by.success ? { by: by.data, at: event.createdAt } : null;
}

export async function latestRunStart(runId: string | null | undefined, latest: () => Promise<StartEvent[]>): Promise<CopilotRunStart | null> {
  if (!runId) return null;
  const [event] = await latest();
  return event?.runId === runId ? runStartOf(event) : null;
}
