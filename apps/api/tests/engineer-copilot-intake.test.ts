// Engineer Copilot intake hooks (plan clipboard:Gi_zzOto4H1X S8): an abandoned FAILED / CONFLICT merge-queue ticket becomes one FIX project
// (dedupe by ticket id, never again once closed, not while its branch is an open project's), the sweep then skips it, and a SpaceApp GitHub issue
// is submitted only while the owner has an Engineer lead pane.
import { describe, expect, it, vi } from "vitest";
import { InMemoryEngineerCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { engineerCopilotPaneMetadataSchema, type DeployQueueTicket } from "@space/contracts";
import { createEngineerCopilotService } from "../src/engineer-copilot/service.js";
import { createEngineerPool } from "../src/engineer-copilot/pool.js";
import { ENGINEER_TICKET_GRACE_MS, githubIntake, queueIntake, submitIfLead, withoutEngineerTickets } from "../src/engineer-copilot/intake.js";
import { FAILED_TICKET_GRACE_MS, sweepSignals } from "../src/nous/sweep-signals.js";

const OWNER = "user:operator";
const NOW = Date.now(); // the pool tick reads the real clock
const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const ticket = (id: string, status: DeployQueueTicket["status"], branch: string, msAgo: number, extra: Partial<DeployQueueTicket> = {}) => ({
  id, status, branch, summary: `work on ${branch}`, sha: "a".repeat(40), submittedAt: at(msAgo + 60_000), updatedAt: at(msAgo), note: "tests failed", deployedCommit: null,
  conflictFiles: [], autoResolvedFiles: [], remotes: null, statusSince: at(msAgo), submitter: null, ...extra }) as DeployQueueTicket;
const setup = (withLead = true) => {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Engineer", initialPaneCount: 0 }, undefined, OWNER);
  if (withLead) store.updateEngineerCopilotMetadata(store.createPane({ roomId: room.id, title: "Engineer Copilot", mode: "ENGINEER_COPILOT", terminalRuntimeId: "cli:claude" }).id,
    engineerCopilotPaneMetadataSchema.parse({ version: 1, settings: { paused: true, parallelLimit: 10, autoTriageSmall: true } }));
  return { store, service: createEngineerCopilotService({ repository: new InMemoryEngineerCopilotRepository(), store }) };
};

describe("Engineer Copilot intake", () => {
  const old = ENGINEER_TICKET_GRACE_MS + 60_000;
  const queue = { active: [], recent: [
    ticket("q-20261205-100000-aaaa", "FAILED", "feat/a", old),
    ticket("q-20261205-100000-bbbb", "CONFLICT", "feat/b", old, { conflictFiles: ["apps/api/src/x.ts", "/etc/passwd"] }),
    ticket("q-20261205-100000-cccc", "FAILED", "feat/c", ENGINEER_TICKET_GRACE_MS - 60_000), // still the submitter's to fix
    ticket("q-20261205-100000-dddd", "FAILED", "feat/d", old), ticket("q-20261205-110000-eeee", "DEPLOYED", "feat/d", 1000), // sent again
    ticket("q-20261205-100000-ffff", "DEPLOYED", "feat/f", old)] };

  it("takes abandoned FAILED and CONFLICT tickets before the sweep's grace, with conflict files as areas", () => {
    expect(ENGINEER_TICKET_GRACE_MS).toBeLessThan(FAILED_TICKET_GRACE_MS);
    const inputs = queueIntake(queue, [], NOW);
    expect(inputs.map((input) => input.dedupeKey)).toEqual(["q-20261205-100000-aaaa", "q-20261205-100000-bbbb"]);
    expect(inputs[0]).toMatchObject({ kind: "FIX", source: "QUEUE", sourceRef: "q-20261205-100000-aaaa", areas: [] });
    expect(inputs[1]!.areas).toEqual(["apps/api/src/x.ts"]);
    expect(inputs[1]!.brief).toContain("Merge dev into the branch");
  });

  it("submits once from the pool tick, never again after the project closes, and skips a branch an open project works", async () => {
    const { store, service } = setup();
    const tick = createEngineerPool({ service, store, queue: async () => queue, openPane: vi.fn(), startCli: vi.fn(), closePane: vi.fn(),
      kickoff: { ready: async () => false, send: vi.fn() }, log: { warn: () => undefined } }).tick;
    await tick();
    await tick();
    const projects = await service.projects(OWNER);
    expect(projects.map((project) => [project.dedupeKey, project.status]).sort()).toEqual([["q-20261205-100000-aaaa", "QUEUED"], ["q-20261205-100000-bbbb", "READY"]]);
    await service.setStatus(OWNER, projects.find((project) => project.dedupeKey === "q-20261205-100000-aaaa")!.id, "CANCELLED", { role: "OPERATOR", paneId: null }, "not worth it");
    await tick();
    expect(await service.projects(OWNER)).toHaveLength(2);
    expect(queueIntake(queue, [{ ...projects[0]!, dedupeKey: "other", status: "RUNNING", branch: "feat/a" }], NOW).map((input) => input.dedupeKey)).toEqual(["q-20261205-100000-bbbb"]);
  });

  it("hands the sweep no failed ticket the Engineer Copilot holds", async () => {
    const { service } = setup();
    const late = { active: [], recent: [ticket("q-20261205-090000-aaaa", "FAILED", "feat/a", FAILED_TICKET_GRACE_MS + 60_000)] };
    const signals = sweepSignals(late, [], NOW);
    expect(signals.map((signal) => signal.key)).toEqual(["sweep:failed:q-20261205-090000-aaaa"]);
    await service.submit(OWNER, queueIntake(late, [], NOW)[0]);
    expect(withoutEngineerTickets(signals, await service.projects(OWNER))).toEqual([]);
  });

  it("submits a GitHub issue only while a lead pane exists, keyed by its URL", async () => {
    const issue = { number: 4, title: "Bug", url: "https://github.com/o/space/issues/4" };
    const without = setup(false);
    expect(await submitIfLead(without.service, without.store, OWNER, githubIntake("o/space", issue))).toBeNull();
    const { store, service } = setup();
    expect((await submitIfLead(service, store, OWNER, githubIntake("o/space", issue)))?.duplicateOf).toBeNull();
    expect((await submitIfLead(service, store, OWNER, githubIntake("o/space", issue)))?.duplicateOf).toEqual(expect.stringMatching(/^engproj:/));
    expect((await service.projects(OWNER))[0]).toMatchObject({ source: "GITHUB", dedupeKey: issue.url, kind: "FIX" });
  });
});
