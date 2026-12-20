// Engineer Copilot cross-family review panel (plan clipboard:wjbcnXYbOZBZ steps 2-3): Claude, Codex and Gemini judge the committed diff in
// parallel; a missing or off-schema verdict is never substituted; a ticket reported without SHIP for its commit goes to NEEDS_DECISION with a
// REVIEW_GATE question, and a person's answer to that question clears exactly that commit.
import { describe, expect, it } from "vitest";
import { InMemoryEngineerCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { engineerCopilotPaneMetadataSchema, engineerReviewSchema, type EngineerReview } from "@space/contracts";
import { ProviderFailure } from "../src/asteroids-arena/providers.js";
import { ENGINEER_REVIEW_MODELS, parseEngineerVerdict, runEngineerReviewPanel, type EngineerModelCaller } from "../src/engineer-copilot/review-panel.js";
import { createEngineerCopilotService, type EngineerReviewer } from "../src/engineer-copilot/service.js";

const OWNER = "user:operator";
const SHA = "a".repeat(40);
const SHA2 = "b".repeat(40);
const LOW = JSON.stringify({ win: "HIGH", shippingRisk: "LOW", complexityWorthIt: true, findings: [] });
const PROJECT = { id: "engproj:abcdef12", title: "Faster folders", brief: "Make folders load faster." };

describe("Engineer review panel", () => {
  it("parses the verdict object out of a chatty answer and refuses off-schema ones", () => {
    expect(parseEngineerVerdict(`Here you go:\n${LOW}\nThanks`)).toMatchObject({ shippingRisk: "LOW" });
    expect(parseEngineerVerdict('{"win":"HUGE","shippingRisk":"LOW","complexityWorthIt":true,"findings":[]}')).toBeNull();
    expect(parseEngineerVerdict("no json")).toBeNull();
  });

  it("asks one model per family in parallel and ships only when all three answer LOW", async () => {
    const asked: string[] = [];
    const call: EngineerModelCaller = async ({ modelId, prompt }) => { asked.push(modelId); expect(prompt).toContain("diff --git"); return LOW; };
    const review = await runEngineerReviewPanel({ project: PROJECT, commit: SHA, diff: "diff --git a/x b/x", call, signal: new AbortController().signal });
    expect(asked.sort()).toEqual(Object.values(ENGINEER_REVIEW_MODELS).sort());
    expect(engineerReviewSchema.parse(review).outcome).toBe("SHIP");
  });

  it("marks a family missing on a provider failure or a bad answer, and holds on a medium risk", async () => {
    const failing: EngineerModelCaller = async ({ modelId }) => {
      if (modelId === ENGINEER_REVIEW_MODELS.GEMINI) throw new ProviderFailure("quota", "limit");
      return modelId === ENGINEER_REVIEW_MODELS.CODEX ? "I think it is fine" : LOW;
    };
    const review = await runEngineerReviewPanel({ project: PROJECT, commit: SHA, diff: "d", call: failing, signal: new AbortController().signal });
    expect(review.outcome).toBe("MISSING");
    expect(review.reviews.find((item) => item.family === "GEMINI")).toMatchObject({ verdict: null, failure: "quota" });
    expect(review.reviews.find((item) => item.family === "CODEX")).toMatchObject({ verdict: null, failure: "invalid_answer" });
    const medium: EngineerModelCaller = async ({ modelId }) => modelId === ENGINEER_REVIEW_MODELS.CLAUDE ? LOW.replace('"LOW"', '"MEDIUM"') : LOW;
    expect((await runEngineerReviewPanel({ project: PROJECT, commit: SHA, diff: "d", call: medium, signal: new AbortController().signal })).outcome).toBe("HOLD");
  });
});

function fixture(outcome: EngineerReview["outcome"]) {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Engineer", initialPaneCount: 0 });
  const repository = new InMemoryEngineerCopilotRepository();
  let head = SHA;
  let finish: () => void = () => undefined;
  const ran = new Promise<void>((resolve) => { finish = resolve; });
  const reviewer: EngineerReviewer = {
    head: async () => head,
    read: async () => ({ commit: head, diff: "diff --git a/x b/x" }),
    run: async (_project, commit) => { setTimeout(finish, 0); return { kind: "REVIEW", commit, outcome, reviews: [], evidence: [] }; },
    checkEvidence: async (evidence) => { if (evidence.some((item) => !item.path.startsWith("/reports/"))) throw new Error("outside reports"); }
  };
  const service = createEngineerCopilotService({ repository, store, reviewer });
  return { store, room, service, ran, setHead: (sha: string) => { head = sha; } };
}
async function runningWorker(f: ReturnType<typeof fixture>, areas = ["docs/x/**"]) {
  const { project } = await f.service.submit(OWNER, { kind: "FIX", title: "Folders", brief: "Faster folders.", source: "NOUS", areas });
  await f.service.lease(OWNER, { parallelLimit: 10, model: "claude:opus", claudeShut: false });
  const pane = f.store.updateEngineerCopilotMetadata(f.store.createPane({ roomId: f.room.id, title: "w", mode: "TERMINAL", terminalRuntimeId: "cli:claude" }).id,
    engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId: project.id }));
  await f.service.next(OWNER, pane);
  return { pane, id: project.id };
}

describe("Engineer review gate", () => {
  it("lets a ticket wait in the queue after a SHIP panel on its commit", async () => {
    const f = fixture("SHIP");
    const { pane } = await runningWorker(f);
    expect(await f.service.requestReview(OWNER, pane, { worktree: "/wt", evidence: [] })).toEqual({ started: true, commit: SHA });
    await f.ran;
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { project } = await f.service.report(OWNER, pane, { message: "Submitted.", ticket: "q-20261220-000000-abcd", worktree: "/wt" });
    expect(project.status).toBe("WAITING_QUEUE");
  });

  it("sends a ticket without SHIP for its commit to NEEDS_DECISION, and the gate answer clears that commit only", async () => {
    const f = fixture("HOLD");
    const { pane, id } = await runningWorker(f);
    await f.service.requestReview(OWNER, pane, { worktree: "/wt", evidence: [] });
    await f.ran;
    await new Promise((resolve) => setTimeout(resolve, 0));
    const held = await f.service.report(OWNER, pane, { message: "Submitted.", ticket: "q-20261220-000000-abcd", worktree: "/wt" });
    expect(held.project.status).toBe("NEEDS_DECISION");
    const [question] = await f.service.events(OWNER, { projectId: id, types: ["QUESTION"] });
    expect(question!.payload).toMatchObject({ kind: "REVIEW_GATE", commit: SHA });
    await f.service.answer(OWNER, question!.id, "Ship it.", { role: "NOUS", paneId: null });
    expect((await f.service.project(OWNER, id)).status).toBe("RUNNING");
    f.setHead(SHA2);
    expect((await f.service.report(OWNER, pane, { message: "Again.", ticket: "q-20261220-000001-abcd", worktree: "/wt" })).project.status).toBe("NEEDS_DECISION");
    await f.service.answer(OWNER, (await f.service.events(OWNER, { projectId: id, types: ["QUESTION"] }))[0]!.id, "Ship.", { role: "NOUS", paneId: null });
    expect((await f.service.report(OWNER, pane, { message: "Again.", ticket: "q-20261220-000002-abcd", worktree: "/wt" })).project.status).toBe("WAITING_QUEUE");
  });

  it("applies no gate where the panel is not wired (dev, tests)", async () => {
    const f = fixture("SHIP");
    const plain = createEngineerCopilotService({ repository: new InMemoryEngineerCopilotRepository(), store: f.store });
    const { project } = await plain.submit(OWNER, { kind: "FIX", title: "F", brief: "B.", source: "NOUS", areas: ["docs/y/**"] });
    await plain.lease(OWNER, { parallelLimit: 10, model: "claude:opus", claudeShut: false });
    const pane = f.store.updateEngineerCopilotMetadata(f.store.createPane({ roomId: f.room.id, title: "w", mode: "TERMINAL", terminalRuntimeId: "cli:claude" }).id,
      engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId: project.id }));
    await plain.next(OWNER, pane);
    await expect(plain.requestReview(OWNER, pane, { worktree: "/wt", evidence: [] })).rejects.toThrow(/stable instance/);
    expect((await plain.report(OWNER, pane, { message: "S.", ticket: "q-20261220-000003-abcd" })).project.status).toBe("WAITING_QUEUE");
  });

  it("refuses to review a web change without evidence and keeps the evidence on the verdict", async () => {
    const f = fixture("SHIP");
    const { pane, id } = await runningWorker(f, ["apps/web/src/features/files/**"]);
    await expect(f.service.requestReview(OWNER, pane, { worktree: "/wt", evidence: [] })).rejects.toThrow(/AGENT_PROOF room/);
    await expect(f.service.requestReview(OWNER, pane, { worktree: "/wt", evidence: [{ kind: "SCREENSHOT", path: "/tmp/x.png" }] })).rejects.toThrow(/outside reports/);
    await f.service.requestReview(OWNER, pane, { worktree: "/wt", evidence: [{ kind: "VIDEO", path: "/reports/folders.mp4" }] });
    await f.ran;
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [note] = await f.service.events(OWNER, { projectId: id, types: ["NOTE"] });
    expect(engineerReviewSchema.parse(note!.payload).evidence).toEqual([{ kind: "VIDEO", path: "/reports/folders.mp4" }]);
  });
});

describe("checkEngineerEvidence", () => {
  it("accepts only existing files under the reports root", async () => {
    const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { checkEngineerEvidence } = await import("../src/engineer-copilot/review-panel.js");
    const dir = await mkdtemp(join(tmpdir(), "engineer-evidence-"));
    await mkdir(join(dir, "reports"));
    await writeFile(join(dir, "reports", "shot.png"), "png");
    await writeFile(join(dir, "outside.png"), "png");
    await expect(checkEngineerEvidence([{ kind: "SCREENSHOT", path: join(dir, "reports", "shot.png") }], join(dir, "reports"))).resolves.toBeUndefined();
    await expect(checkEngineerEvidence([{ kind: "SCREENSHOT", path: join(dir, "reports", "..", "outside.png") }], join(dir, "reports"))).rejects.toThrow(/not a file under/);
    await expect(checkEngineerEvidence([{ kind: "VIDEO", path: join(dir, "reports", "missing.mp4") }], join(dir, "reports"))).rejects.toThrow(/not a file under/);
  });
});
