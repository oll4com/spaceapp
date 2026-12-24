// Engineer Copilot cross-family review panel (plan clipboard:wjbcnXYbOZBZ steps 2-3): Claude, Codex and Gemini judge the committed diff in
// parallel; a missing or off-schema verdict is never substituted; a ticket reported without SHIP for its commit goes to NEEDS_DECISION with a
// REVIEW_GATE question, and a person's answer to that question clears exactly that commit.
import { describe, expect, it } from "vitest";
import { InMemoryEngineerCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { engineerCopilotPaneMetadataSchema, engineerReviewSchema, type EngineerReview } from "@space/contracts";
import { ProviderFailure } from "../src/asteroids-arena/providers.js";
import { ENGINEER_REVIEW_MODELS, ENGINEER_REVIEW_PROMPT_MAX_BYTES, engineerReviewModels, parseEngineerVerdict, runEngineerReviewPanel, type EngineerModelCaller } from "../src/engineer-copilot/review-panel.js";
import { createEngineerCopilotService, type EngineerReviewer } from "../src/engineer-copilot/service.js";
import { createCouncilModelCaller } from "../src/council/wiring.js";
import type { CliAgentChatInput } from "../src/chess/chess-cli.js";
import { submitReady } from "./support/engineer-ready.js";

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

  it("follows the live catalog for Claude and GPT and keeps Gemini on Hydrogen", async () => {
    const models = ["codex/gpt-9-astra", "codex/gpt-6-astra", "claude/claude-sonnet-9", "claude/claude-opus-9", "antigravity/gemini-9-neon-high"].map((id) => ({ id }));
    expect(await engineerReviewModels(async () => ({ models }))).toEqual({ CLAUDE: "claude/claude-opus-9", CODEX: "codex/gpt-9-astra", GEMINI: "antigravity/gemini-4-hydrogen-high" });
    expect(await engineerReviewModels(async () => ({ models: [] }))).toEqual(ENGINEER_REVIEW_MODELS);
  });

  it("asks one model per family in parallel and ships only when all three answer LOW", async () => {
    const asked: string[] = [];
    const call: EngineerModelCaller = async ({ modelId, prompt }) => { asked.push(modelId); expect(prompt).toContain("diff --git"); return LOW; };
    const review = await runEngineerReviewPanel({ models: ENGINEER_REVIEW_MODELS, project: PROJECT, commit: SHA, diff: "diff --git a/x b/x", call, signal: new AbortController().signal });
    expect(asked.sort()).toEqual(Object.values(ENGINEER_REVIEW_MODELS).sort());
    expect(engineerReviewSchema.parse(review).outcome).toBe("SHIP");
  });

  it("skips a family on a provider failure or a bad answer, and holds on a medium risk", async () => {
    const failing: EngineerModelCaller = async ({ modelId }) => {
      if (modelId === ENGINEER_REVIEW_MODELS.GEMINI) throw new ProviderFailure("quota", "limit");
      return modelId === ENGINEER_REVIEW_MODELS.CODEX ? "I think it is fine" : LOW;
    };
    const review = await runEngineerReviewPanel({ models: ENGINEER_REVIEW_MODELS, project: PROJECT, commit: SHA, diff: "d", call: failing, signal: new AbortController().signal });
    expect(review.outcome).toBe("SHIP");
    expect(review.reviews.find((item) => item.family === "GEMINI")).toMatchObject({ verdict: null, failure: "quota: limit" });
    expect(review.reviews.find((item) => item.family === "CODEX")).toMatchObject({ verdict: null, failure: "invalid_answer" });
    const unknownModel: EngineerModelCaller = async () => { throw new Error("model gemini-4-neon is not recognized"); };
    expect((await runEngineerReviewPanel({ models: ENGINEER_REVIEW_MODELS, project: PROJECT, commit: SHA, diff: "d", call: unknownModel, signal: new AbortController().signal })).reviews[0]?.failure).toBe("error: model gemini-4-neon is not recognized");
    const medium: EngineerModelCaller = async ({ modelId }) => modelId === ENGINEER_REVIEW_MODELS.CLAUDE ? LOW.replace('"LOW"', '"MEDIUM"') : LOW;
    expect((await runEngineerReviewPanel({ models: ENGINEER_REVIEW_MODELS, project: PROJECT, commit: SHA, diff: "d", call: medium, signal: new AbortController().signal })).outcome).toBe("HOLD");
    const outOfTokens: EngineerModelCaller = async () => { throw new ProviderFailure("quota", "limit"); };
    expect((await runEngineerReviewPanel({ models: ENGINEER_REVIEW_MODELS, project: PROJECT, commit: SHA, diff: "d", call: outOfTokens, signal: new AbortController().signal })).outcome).toBe("MISSING");
  });

  it("fails a diff over the agent-chat bound as too_large without calling a model", async () => {
    let calls = 0;
    const call: EngineerModelCaller = async () => { calls += 1; return LOW; };
    const big = await runEngineerReviewPanel({ models: ENGINEER_REVIEW_MODELS, project: PROJECT, commit: SHA, diff: "x".repeat(ENGINEER_REVIEW_PROMPT_MAX_BYTES), call, signal: new AbortController().signal });
    expect(calls).toBe(0);
    expect(big.reviews.every((item) => item.failure === "too_large")).toBe(true);
    expect((await runEngineerReviewPanel({ models: ENGINEER_REVIEW_MODELS, project: PROJECT, commit: SHA, diff: "x".repeat(20_000), call, signal: new AbortController().signal })).outcome).toBe("SHIP");
  });

  it("sends Claude and Gemini review turns to the worker with the review scope (the agent-review bound)", async () => {
    const sent: CliAgentChatInput[] = [];
    const call = createCouncilModelCaller({ config: { instance: "stable" }, claudeUsageProvider: async () => { throw new Error("no usage"); }, gatewayAccounts: async () => [],
      runCliMove: async (input) => { sent.push(input); return LOW; } });
    for (const modelId of [ENGINEER_REVIEW_MODELS.CLAUDE, ENGINEER_REVIEW_MODELS.GEMINI]) {
      await call({ modelId, prompt: "x".repeat(20_000), role: "member", signal: new AbortController().signal, runId: "engineer-review:t" });
    }
    expect(sent.map((input) => [input.runtimeId, input.scope])).toEqual([["cli:claude", "review"], ["cli:gemini", "review"]]);
  });
});

function fixture(outcome: EngineerReview["outcome"]) {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Engineer", initialPaneCount: 0 });
  const repository = new InMemoryEngineerCopilotRepository();
  let head = SHA;
  let onTarget = true;
  const bases: (string | undefined)[] = [];
  let finish: () => void = () => undefined;
  const ran = new Promise<void>((resolve) => { finish = resolve; });
  const reviewer: EngineerReviewer = {
    head: async () => head,
    read: async (_worktree, base) => { bases.push(base); return { commit: head, diff: "diff --git a/x b/x", baseCommit: SHA2 }; },
    onTarget: async (_worktree, baseCommit) => onTarget && baseCommit === SHA2,
    run: async (_project, commit) => { setTimeout(finish, 0); return { kind: "REVIEW", commit, outcome, reviews: [], evidence: [] }; },
    checkEvidence: async (evidence) => { if (evidence.some((item) => !item.path.startsWith("/reports/"))) throw new Error("outside reports"); }
  };
  const service = createEngineerCopilotService({ repository, store, reviewer });
  return { store, room, service, ran, bases, setHead: (sha: string) => { head = sha; }, setOnTarget: (value: boolean) => { onTarget = value; } };
}
async function runningWorker(f: ReturnType<typeof fixture>, areas = ["docs/x/**"]) {
  const { project } = await submitReady(f.service, OWNER, { kind: "FIX", title: "Folders", brief: "Faster folders.", source: "NOUS", areas });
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

  it("holds a SHIP whose reviewed base is off the ticket's target (an update-ref'd origin/dev)", async () => {
    const f = fixture("SHIP");
    const { pane, id } = await runningWorker(f);
    await f.service.requestReview(OWNER, pane, { worktree: "/wt", evidence: [] });
    await f.ran;
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [note] = await f.service.events(OWNER, { projectId: id, types: ["NOTE"] });
    expect(engineerReviewSchema.parse(note!.payload).baseCommit).toBe(SHA2);
    f.setOnTarget(false);
    expect((await f.service.report(OWNER, pane, { message: "Submitted.", ticket: "q-20261220-000005-abcd", worktree: "/wt" })).project.status).toBe("NEEDS_DECISION");
    const [question] = await f.service.events(OWNER, { projectId: id, types: ["QUESTION"] });
    expect(question!.payload).toMatchObject({ kind: "REVIEW_GATE", commit: SHA });
    await f.service.answer(OWNER, question!.id, "Ship it.", { role: "NOUS", paneId: null });
    expect((await f.service.report(OWNER, pane, { message: "Again.", ticket: "q-20261220-000006-abcd", worktree: "/wt" })).project.status).toBe("WAITING_QUEUE");
  });

  it("lets a ticket through when no family could review its commit (operator 21/12: tokens run out for days)", async () => {
    const f = fixture("MISSING");
    f.setOnTarget(false);
    const { pane } = await runningWorker(f);
    await f.service.requestReview(OWNER, pane, { worktree: "/wt", evidence: [] });
    await f.ran;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await f.service.report(OWNER, pane, { message: "Submitted.", ticket: "q-20261220-000004-abcd", worktree: "/wt" })).project.status).toBe("WAITING_QUEUE");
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
    // By commit, not [0]: two questions in the same millisecond have no fixed order.
    await f.service.answer(OWNER, (await f.service.events(OWNER, { projectId: id, types: ["QUESTION"] })).find((item) => item.payload.commit === SHA2)!.id, "Ship.", { role: "NOUS", paneId: null });
    expect((await f.service.report(OWNER, pane, { message: "Again.", ticket: "q-20261220-000002-abcd", worktree: "/wt" })).project.status).toBe("WAITING_QUEUE");
  });

  it("applies no gate where the panel is not wired (dev, tests)", async () => {
    const f = fixture("SHIP");
    const plain = createEngineerCopilotService({ repository: new InMemoryEngineerCopilotRepository(), store: f.store });
    const { project } = await submitReady(plain, OWNER, { kind: "FIX", title: "F", brief: "B.", source: "NOUS", areas: ["docs/y/**"] });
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

describe("engineer review worktree and base", () => {
  it("passes the typed base to the reader, none by default, and rejects option-like or local refs", async () => {
    const { engineerReviewRequestSchema } = await import("../src/engineer-copilot/service.js");
    expect(engineerReviewRequestSchema.parse({ worktree: "/wt" }).base).toBeUndefined();
    expect(engineerReviewRequestSchema.parse({ worktree: "/wt", base: "origin/rel/nous-0.7.6" }).base).toBe("origin/rel/nous-0.7.6");
    for (const base of ["--output=/tmp/x", "origin/dev..HEAD", "a b", "main", "HEAD~1"]) expect(engineerReviewRequestSchema.safeParse({ worktree: "/wt", base }).success).toBe(false);
    const f = fixture("SHIP");
    const { pane } = await runningWorker(f);
    await f.service.requestReview(OWNER, pane, { worktree: "/wt", base: "origin/rel/nous-0.7.6", evidence: [] });
    expect(f.bases).toEqual(["origin/rel/nous-0.7.6"]);
  });

  it("accepts a worktree under any root after realpath and rejects paths outside or escaping through a symlink", async () => {
    const { mkdtemp, mkdir, realpath, symlink } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { execFileSync } = await import("node:child_process");
    const { engineerWorktreePath } = await import("../src/engineer-copilot/review-panel.js");
    const dir = await realpath(await mkdtemp(join(tmpdir(), "engineer-worktree-")));
    for (const sub of ["space/wt", "active/nous-app", "outside", "active/scratch"]) await mkdir(join(dir, sub), { recursive: true });
    for (const sub of ["space/wt", "active/nous-app", "outside"]) execFileSync("git", ["init", "-q", join(dir, sub)]);
    await symlink(join(dir, "outside"), join(dir, "active", "escape"));
    const roots = { space: join(dir, "space"), other: join(dir, "active") };
    await expect(engineerWorktreePath(join(dir, "space", "wt"), roots)).resolves.toEqual({ path: join(dir, "space", "wt"), space: true });
    await expect(engineerWorktreePath(join(dir, "active", "nous-app"), roots)).resolves.toEqual({ path: join(dir, "active", "nous-app"), space: false });
    await expect(engineerWorktreePath(join(dir, "outside"), roots)).rejects.toThrow(/is not a worktree under/);
    await expect(engineerWorktreePath(join(dir, "active", "escape"), roots)).rejects.toThrow(/is not a worktree under/);
    await expect(engineerWorktreePath(join(dir, "active", "..", "outside"), roots)).rejects.toThrow(/is not a worktree under/);
    await expect(engineerWorktreePath(join(dir, "active"), roots)).rejects.toThrow(/is not a worktree under/);
    await expect(engineerWorktreePath(join(dir, "active", "scratch"), roots)).rejects.toThrow(/not the top level of a git worktree/);
  });

  it("diffs a real repo against its typed base and keeps SpaceApp worktrees on origin/dev", async () => {
    const { mkdtemp, mkdir, realpath, stat, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { execFileSync } = await import("node:child_process");
    const { readEngineerDiff } = await import("../src/engineer-copilot/review-panel.js");
    const dir = await realpath(await mkdtemp(join(tmpdir(), "engineer-diff-")));
    const roots = { space: join(dir, "space"), other: join(dir, "active") };
    const repo = (path: string) => {
      const git = (...args: string[]) => execFileSync("git", ["-C", path, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args]);
      git("init", "-q", "-b", "main");
      return git;
    };
    for (const sub of ["space/wt", "active/nous-app"]) await mkdir(join(dir, sub), { recursive: true });
    const nous = repo(join(dir, "active", "nous-app"));
    await writeFile(join(dir, "active", "nous-app", "a.txt"), "old\n");
    nous("add", "."); nous("commit", "-qm", "base"); nous("update-ref", "refs/remotes/origin/rel/nous-0.7.6", "HEAD");
    await writeFile(join(dir, "active", "nous-app", "a.txt"), "new\n");
    nous("commit", "-qam", "change");
    const { diff } = await readEngineerDiff(join(dir, "active", "nous-app"), "origin/rel/nous-0.7.6", roots);
    expect(diff).toContain("+new");
    await expect(readEngineerDiff(join(dir, "active", "nous-app"), "origin/rel/nous-0.7.5", roots)).rejects.toThrow(/does not exist/);
    await expect(readEngineerDiff(join(dir, "active", "nous-app"), undefined, roots)).rejects.toThrow(/pass its base/);
    nous("tag", "origin/rel/nous-0.7.5", "HEAD");
    await expect(readEngineerDiff(join(dir, "active", "nous-app"), "origin/rel/nous-0.7.5", roots)).rejects.toThrow(/does not exist/);
    // The repo's own diff.external never runs as the API user.
    nous("config", "diff.external", `touch ${join(dir, "ran")}`);
    expect((await readEngineerDiff(join(dir, "active", "nous-app"), "origin/rel/nous-0.7.6", roots)).diff).toContain("+new");
    await expect(stat(join(dir, "ran"))).rejects.toThrow();
    // SpaceApp: the base is dev's live clone HEAD, not a stale or worker-moved origin/dev or dev ref.
    const space = repo(join(dir, "space", "wt")), devRepo = join(dir, "dev");
    const commitFile = async (name: string) => { await writeFile(join(dir, "space", "wt", name), `${name}\n`); space("add", "."); space("commit", "-qm", name); };
    await commitFile("base.txt"); space("update-ref", "refs/remotes/origin/dev", "HEAD"); space("branch", "dev", "HEAD");
    await commitFile("theirs.txt");
    execFileSync("git", ["clone", "-q", join(dir, "space", "wt"), devRepo]);
    await commitFile("mine.txt");
    const spaceDiff = await readEngineerDiff(join(dir, "space", "wt"), undefined, roots, devRepo);
    expect(spaceDiff.diff).toContain("+mine.txt");
    expect(spaceDiff.diff).not.toContain("theirs.txt");
    // Dev's HEAD the worktree's repo has not got yet: a clear error, never a diff from another base.
    execFileSync("git", ["-C", devRepo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "ahead"]);
    await expect(readEngineerDiff(join(dir, "space", "wt"), undefined, roots, devRepo)).rejects.toThrow(/live HEAD .* is not in/);
    await expect(readEngineerDiff(join(dir, "space", "wt"), "origin/rel/nous-0.7.6", roots)).rejects.toThrow(/review base is origin\/dev/);
  });

  it("puts a SpaceApp review's merge-base on target only when dev's live clone has it", async () => {
    const { mkdtemp, mkdir, realpath, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { execFileSync } = await import("node:child_process");
    const { engineerBaseOnTarget, readEngineerDiff } = await import("../src/engineer-copilot/review-panel.js");
    const dir = await realpath(await mkdtemp(join(tmpdir(), "engineer-target-")));
    const roots = { space: join(dir, "space"), other: join(dir, "active") };
    const git = (path: string, ...args: string[]) => execFileSync("git", ["-C", path, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args]).toString().trim();
    const devRepo = join(dir, "dev"), wt = join(dir, "space", "wt"), other = join(dir, "active", "nous-app");
    for (const path of [devRepo, wt, other]) { await mkdir(path, { recursive: true }); git(path, "init", "-q"); }
    await writeFile(join(devRepo, "a.txt"), "dev\n");
    git(devRepo, "add", "."); git(devRepo, "commit", "-qm", "dev");
    git(wt, "fetch", "-q", devRepo, "HEAD"); git(wt, "checkout", "-q", "FETCH_HEAD"); git(wt, "branch", "dev", "HEAD");
    for (const n of ["1", "2"]) { await writeFile(join(wt, "a.txt"), `wt ${n}\n`); git(wt, "commit", "-qam", n); }
    const honest = await readEngineerDiff(wt, undefined, roots, devRepo);
    expect(await engineerBaseOnTarget(wt, honest.baseCommit, roots, devRepo)).toBe(true);
    // A worker moving its own dev ref neither shrinks the diff nor puts a worker commit on target.
    git(wt, "branch", "-f", "dev", "HEAD~1");
    expect((await readEngineerDiff(wt, undefined, roots, devRepo)).baseCommit).toBe(honest.baseCommit);
    expect(await engineerBaseOnTarget(wt, git(wt, "rev-parse", "HEAD~1"), roots, devRepo)).toBe(false);
    git(other, "commit", "-q", "--allow-empty", "-m", "x");
    expect(await engineerBaseOnTarget(other, git(other, "rev-parse", "HEAD"), roots, devRepo)).toBe(false);
    expect(await engineerBaseOnTarget(join(dir, "space", "gone"), honest.baseCommit, roots, devRepo)).toBe(false);
  });
});
