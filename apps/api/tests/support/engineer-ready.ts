import type { Pane } from "@space/contracts";
import type { EngineerCopilotService } from "../../src/engineer-copilot/service.js";

/** Submits a project and passes the lead's duplicate check, as every project does since 23/12; a protected one stays NEEDS_DECISION. */
export async function submitReady(service: EngineerCopilotService, owner: string, input: unknown) {
  const result = await service.submit(owner, input);
  if (result.project.status !== "QUEUED") return result;
  return { ...result, project: await service.triage(owner, { mode: "ENGINEER_COPILOT", id: "pane:lead00001" } as Pane, result.project.id, { check: { outcome: "NEW", evidence: "Not on dev.", compared: [] } }) };
}
