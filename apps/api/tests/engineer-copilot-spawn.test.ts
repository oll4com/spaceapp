// Engineer Copilot children (plan clipboard:wjbcnXYbOZBZ steps 5-6): a running worker splits each finding out as its own project (no cap,
// a repeated finding key is a duplicate, protected areas still wait for the operator), and a child's end lands as a CHILD_STATUS note on its parent.
import { describe, expect, it } from "vitest";
import { InMemoryEngineerCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { engineerCopilotPaneMetadataSchema } from "@space/contracts";
import { createEngineerCopilotService } from "../src/engineer-copilot/service.js";
import { submitReady } from "./support/engineer-ready.js";

const OWNER = "user:operator";

async function hunt() {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Engineer", initialPaneCount: 0 });
  const service = createEngineerCopilotService({ repository: new InMemoryEngineerCopilotRepository(), store });
  const { project } = await submitReady(service, OWNER, { kind: "IMPROVEMENT", title: "Hunt: 10x speed", brief: "Find the 10x speedup.", source: "NOUS", areas: ["docs/hunt/**"], priority: 3 });
  await service.lease(OWNER, { parallelLimit: 10, model: "claude:opus", claudeShut: false });
  const worker = (projectId: string) => store.updateEngineerCopilotMetadata(store.createPane({ roomId: room.id, title: "w", mode: "TERMINAL", terminalRuntimeId: "cli:claude" }).id,
    engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId }));
  const pane = worker(project.id);
  await service.next(OWNER, pane);
  return { service, pane, parentId: project.id, worker };
}

describe("Engineer Copilot children", () => {
  it("spawns every finding as its own project, a repeated key as a duplicate, and holds protected areas", async () => {
    const { service, pane, parentId } = await hunt();
    const first = await service.spawn(OWNER, pane, { kind: "IMPROVEMENT", title: "Faster image decode", brief: "Decode off the main thread.", areas: ["apps/api/src/images/**"], key: "image-decode" });
    expect(first).toMatchObject({ duplicateOf: null, project: { source: "LEAD", sourceRef: parentId, priority: 3, status: "QUEUED" } });
    expect((await service.spawn(OWNER, pane, { kind: "IMPROVEMENT", title: "Image decode again", brief: "Same.", areas: [], key: "image-decode" })).duplicateOf).toBe(first.project.id);
    const held = await service.spawn(OWNER, pane, { kind: "IMPROVEMENT", title: "Warm tweak", brief: "Touch App.tsx.", areas: ["apps/web/src/App.tsx"], key: "warm" });
    expect(held.project.status).toBe("NEEDS_DECISION");
    for (let index = 0; index < 12; index += 1) await service.spawn(OWNER, pane, { kind: "FIX", title: `Finding ${index}`, brief: "b", areas: [], key: `f${index}` });
    const notes = await service.events(OWNER, { projectId: parentId, types: ["NOTE"] });
    expect(notes.filter((note) => note.payload.kind === "CHILD_SPAWNED")).toHaveLength(14);
    expect(notes.find((note) => note.payload.kind === "CHILD_STATUS")?.payload).toMatchObject({ childId: held.project.id, status: "NEEDS_DECISION" });
  });

  it("notes a child's end on the parent and refuses a spawn from a project that is not running", async () => {
    const { service, pane, parentId, worker } = await hunt();
    const { project: child } = await service.spawn(OWNER, pane, { kind: "FIX", title: "Truncated output", brief: "b", areas: ["apps/api/src/out/**"], key: "out" });
    await service.setStatus(OWNER, child.id, "READY", { role: "OPERATOR", paneId: null }, "go");
    await service.lease(OWNER, { parallelLimit: 10, model: "claude:opus", claudeShut: false });
    const childPane = worker(child.id);
    await service.next(OWNER, childPane);
    await service.report(OWNER, childPane, { message: "Done.", status: "DONE" });
    const [note] = (await service.events(OWNER, { projectId: parentId, types: ["NOTE"] })).filter((item) => item.payload.kind === "CHILD_STATUS");
    expect(note?.payload).toEqual({ kind: "CHILD_STATUS", childId: child.id, status: "DONE" });
    await service.report(OWNER, pane, { message: "Hunt done.", status: "DONE" });
    await expect(service.spawn(OWNER, pane, { kind: "FIX", title: "Late", brief: "b", areas: [], key: "late" })).rejects.toThrow(/not running/);
  });
});
