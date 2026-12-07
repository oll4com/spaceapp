// Nous and the Engineer Copilot (plan clipboard:Gi_zzOto4H1X S7): a space_copilot_brief to the lead pane becomes a project (source NOUS, keyed by
// its sourceRef, so a second brief joins the open one as duplicateOf); items list workers' unanswered questions and projects waiting on a
// decision; Nous's answer reaches the worker's question; state reads the projects; the tool schema keeps project fields optional and closed.
import { describe, expect, it } from "vitest";
import { InMemoryEngineerCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { engineerCopilotPaneMetadataSchema } from "@space/contracts";
import { copilotDeps } from "../src/nous/wiring.js";
import { createEngineerCopilotService } from "../src/engineer-copilot/service.js";
import { schemas as nousToolArgSchemas } from "../src/nous/tool-definitions.js";

const OWNER = "user:operator";

function fixture() {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Engineer", initialPaneCount: 0 }, "trace:room", OWNER);
  const lead = store.createPane({ roomId: room.id, title: "Engineer Copilot", mode: "ENGINEER_COPILOT", terminalRuntimeId: "cli:claude" });
  const engineer = createEngineerCopilotService({ repository: new InMemoryEngineerCopilotRepository(), store });
  const deps = copilotDeps({ copilots: { engineer }, store } as never, async () => [])!;
  const worker = (projectId: string) => store.updateEngineerCopilotMetadata(store.createPane({ roomId: room.id, title: "Engineer worker", mode: "TERMINAL", terminalRuntimeId: "cli:claude" }).id,
    engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId }));
  return { lead, engineer, deps, worker };
}

describe("Nous and the Engineer Copilot", () => {
  it("turns a brief to the lead pane into one project and attaches a second brief with the same sourceRef", async () => {
    const { lead, engineer, deps } = fixture();
    const first = await deps.brief(OWNER, lead, "Queue verify times out on big batches\nRaise the bound from measured builds.", { kind: "FIX", sourceRef: "nous_msg:abc123", priority: 1 });
    expect(first).toMatch(/^The Engineer Copilot has project engproj:\S+ \(QUEUED\)/);
    const [project] = await engineer.projects(OWNER);
    expect(project).toMatchObject({ kind: "FIX", source: "NOUS", sourceRef: "nous_msg:abc123", priority: 1, title: "Queue verify times out on big batches" });
    expect(await deps.brief(OWNER, lead, "Same thing, said again", { sourceRef: "nous_msg:abc123" })).toContain(`Already an open Engineer project: ${project!.id}`);
    expect(await engineer.projects(OWNER)).toHaveLength(1);
    expect((await deps.brief(OWNER, lead, "Tidy the Setup tab labels")).startsWith("The Engineer Copilot has project")).toBe(true);
    expect((await engineer.projects(OWNER)).find((each) => each.title === "Tidy the Setup tab labels")).toMatchObject({ kind: "IMPROVEMENT", sourceRef: null });
  });

  it("lists a worker's open question and a protected project for Nous, answers the question, and reads the lead's state", async () => {
    const { lead, engineer, deps, worker } = fixture();
    const { project } = await engineer.submit(OWNER, { kind: "FIX", title: "Queue bound", brief: "b", source: "NOUS", areas: ["scripts/space-queue*"] });
    const held = await engineer.submit(OWNER, { kind: "FIX", title: "Room switch", brief: "b", source: "NOUS", areas: ["apps/web/src/App.tsx"] });
    expect(held.project.status).toBe("NEEDS_DECISION");
    const pane = worker(project.id);
    expect((await engineer.lease(OWNER, { parallelLimit: 10, model: "claude:opus", claudeShut: false })).project?.id).toBe(project.id);
    await engineer.next(OWNER, pane);
    const { question } = await engineer.ask(OWNER, pane, "Keep the 3 minute bound or measure again?");
    const items = await deps.items(OWNER);
    expect(items).toEqual(expect.arrayContaining([
      expect.objectContaining({ copilot: "ENGINEER", kind: "QUESTION", id: question.id, detail: `project ${project.id}` }),
      expect.objectContaining({ copilot: "ENGINEER", kind: "NEEDS_DECISION", id: held.project.id })]));
    expect(await deps.answerQuestion(OWNER, { copilot: "ENGINEER", questionId: question.id, paneId: null, answer: "Keep 3 minutes." })).toContain("Answered");
    expect((await deps.items(OWNER)).some((item) => item.id === question.id)).toBe(false);
    const state = JSON.parse(await deps.state(OWNER, lead));
    expect(state.settings.parallelLimit).toBe(10);
    expect(state.projects.map((each: { id: string }) => each.id)).toEqual(expect.arrayContaining([project.id, held.project.id]));
  });

  it("keeps space_copilot_brief's project fields optional and closed", () => {
    const schema = nousToolArgSchemas.space_copilot_brief;
    expect(schema.safeParse({ room: "Engineer", pane: "Engineer Copilot", text: "Fix it" }).success).toBe(true);
    expect(schema.safeParse({ room: "Engineer", pane: "Engineer Copilot", text: "Fix it", project: { kind: "CHECK", areas: ["apps/api/src/nous/**"] } }).success).toBe(true);
    expect(schema.safeParse({ room: "Engineer", pane: "Engineer Copilot", text: "Fix it", project: { kind: "DEPLOY" } }).success).toBe(false);
    expect(schema.safeParse({ room: "Engineer", pane: "Engineer Copilot", text: "Fix it", project: { areas: ["/etc/passwd"] } }).success).toBe(false);
    expect(schema.safeParse({ room: "Engineer", pane: "Engineer Copilot", text: "Fix it", project: { model: "sonnet" } }).success).toBe(false);
  });
});
