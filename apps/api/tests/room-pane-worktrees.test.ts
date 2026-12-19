import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { type AgentRuntimeRegistry, type RoomPaneBatchItem, type SpaceWorktree } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { operatorPaneReason } from "../src/queue-operator-grants.js";
import { createRoomPaneCommands } from "../src/room-pane-commands.js";
import { execGit, WorktreeService } from "../src/worktrees/worktree-service.js";

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function scratchRoot() {
  const base = join(homedir(), "agent-workspace", "active");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "pane-worktrees-test-"));
  roots.push(root);
  return root;
}

function setup(service: WorktreeService, projectPath: string) {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Provisioning", projectPath, initialPaneCount: 0 });
  const registry: AgentRuntimeRegistry = {
    checkedAt: new Date().toISOString(),
    data: ["codex", "opencode"].map(id => ({
      id: `cli:${id}`, providerId: id, providerName: id, agentId: id, agentName: id, displayName: id,
      capabilities: ["CLI"], adapterStatus: "ENABLED", authMode: "NONE", authState: "READY",
      authReason: "Test fixture", canStartLogin: false, status: "ENABLED", statusReason: "Test fixture",
      commandName: id, detectedCommandPath: null, defaultModelId: null, supportedReasoningEfforts: [],
      checkedAt: new Date().toISOString()
    }))
  };
  return { room, commands: createRoomPaneCommands({ store, worktreeService: service,
    discover: async () => registry, enabledRuntimeIds: async () => registry.data.map(runtime => runtime.id),
    harnessAvailable: async () => true }) };
}

function items(count: number): RoomPaneBatchItem[] {
  return Array.from({ length: count }, (_, index) => ({ mode: "TERMINAL",
    terminalRuntimeId: index % 2 ? "cli:opencode" : "cli:codex", useWorktree: true,
    worktreeBranch: `test/pane-${index}` }));
}

it("overlaps slow cold provisioning within a bound, preserving order and failure fallback", async () => {
  const service = new WorktreeService(await scratchRoot());
  const { room, commands } = setup(service, "/test/project");
  let active = 0, peak = 0, released = false;
  const release: Array<() => void> = [];
  vi.spyOn(service, "createWorktree").mockImplementation(async input => {
    active++;
    peak = Math.max(peak, active);
    try {
      if (!released) await new Promise<void>(resolve => release.push(resolve));
      if (input.branchName === "test/pane-2") throw new Error("fixture failure");
      return { worktreePath: `/test/${input.branchName}` } as SpaceWorktree;
    } finally { active--; }
  });
  const result = commands.resolve(room.id, [...items(12), { mode: "FILES" }]);
  try {
    await expect.poll(() => active, { timeout: 500 }).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
  } finally {
    released = true;
    release.reverse().forEach(resolve => resolve());
    await result;
  }
  expect((await result).map(pane => pane.cwd)).toEqual([
    "/test/test/pane-0", "/test/test/pane-1", "/test/project", "/test/test/pane-3",
    "/test/test/pane-4", "/test/test/pane-5", "/test/test/pane-6", "/test/test/pane-7",
    "/test/test/pane-8", "/test/test/pane-9", "/test/test/pane-10", "/test/test/pane-11", "/test/project"
  ]);
  expect((await result).slice(0, 4).map(pane => pane.terminalRuntimeId))
    .toEqual(["cli:codex", "cli:opencode", "cli:codex", "cli:opencode"]);
  expect(active).toBe(0);
  expect(peak).toBeLessThanOrEqual(4);
});

it("validates the whole batch before creating any worktree", async () => {
  const service = new WorktreeService(await scratchRoot());
  const { room, commands } = setup(service, "/test/project");
  const create = vi.spyOn(service, "createWorktree").mockResolvedValue({ worktreePath: "/test/new" } as SpaceWorktree);
  await expect(commands.resolve(room.id, [...items(1), { mode: "TERMINAL", terminalRuntimeId: "cli:missing" }]))
    .rejects.toThrow("Pane type is not in the room command catalog.");
  expect(create).not.toHaveBeenCalled();
});

it.each([false, true])("creates sixteen isolated and recorded Git worktrees (unborn repository: %s)", async unborn => {
  const root = await scratchRoot();
  const repo = join(root, "repo");
  await mkdir(repo);
  expect((await execGit(repo, ["init", "-b", "main"])).code).toBe(0);
  await writeFile(join(repo, "fixture.txt"), "owned fixture\n");
  if (!unborn) {
    expect((await execGit(repo, ["add", "."])).code).toBe(0);
    expect((await execGit(repo, ["-c", "user.name=Test", "-c", "user.email=test@local", "commit", "-m", "fixture"])).code).toBe(0);
  }
  const service = new WorktreeService(join(root, "worktrees"));
  const { room, commands } = setup(service, repo);
  const panes = await commands.resolve(room.id, items(16));
  expect(new Set(panes.map(pane => pane.cwd)).size).toBe(16);
  for (const [index, pane] of panes.entries()) {
    expect(pane.cwd).not.toBe(repo);
    expect(await readFile(join(pane.cwd!, "fixture.txt"), "utf8")).toBe("owned fixture\n");
    expect(await service.getRecordedWorktree(pane.cwd!)).toMatchObject({ branch: `test/pane-${index}`, status: "ACTIVE" });
  }
  expect(Object.keys((await service.readRegistry()).worktrees)).toHaveLength(32);
  if (unborn) expect((await execGit(repo, ["rev-list", "--count", "main"])).stdout.trim()).toBe("1");
}, 30_000);

it("gives a T3 Code pane its own worktree of the room project, as for CLI panes", async () => {
  const service = new WorktreeService(await scratchRoot());
  const create = vi.spyOn(service, "createWorktree").mockImplementation(async input =>
    ({ worktreePath: `/opt/spaceapp/var/worktrees/wt-t3-${input.repoPath.split("/").pop()}` }) as SpaceWorktree);
  for (const [projectPath, repoPath] of [["/opt/spaceapp", "/opt/spaceapp"], [null, "/opt/spaceapp"], ["/test/project", "/test/project"]] as const) {
    const { room, commands } = setup(service, projectPath as string);
    const [isolated, shared] = await commands.resolve(room.id, [{ mode: "T3CODE", useWorktree: true }, { mode: "T3CODE" }]);
    expect(isolated).toMatchObject({ mode: "T3CODE", cwd: `/opt/spaceapp/var/worktrees/wt-t3-${repoPath.split("/").pop()}` });
    expect(shared!.cwd).toBeUndefined();
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ repoPath, linkModules: true, branchName: undefined }));
    // No base: the service picks the queue default and reuses an existing pane branch as is.
    expect(create.mock.lastCall?.[0]).not.toHaveProperty("baseBranch");
  }
  expect(create).toHaveBeenCalledTimes(3);
});

it("opens Nous's panes blue, the operator's yellow and a Task's or agent's purple, and a fresh pane Nous opened is never the operator's", async () => {
  const { room, commands } = setup(new WorktreeService(await scratchRoot()), "/test/project");
  const open = (requestId: string, counts: Record<string, number> = { files: 1 }, byOperator = false) => commands.execute(room.id, "user_1", { requestId, catalogVersion: commands.version, action: { type: "OPEN_PANES", counts } }, "trace_1", byOperator);
  expect((await open("nous:turn_1:call_1")).data.map(pane => pane.categoryColor)).toEqual(["blue"]);
  expect((await open("room-agent:abc")).data.map(pane => pane.categoryColor)).toEqual(["purple"]);
  expect((await open("req:web_operator", { files: 1 }, true)).data.map(pane => pane.categoryColor)).toEqual(["yellow"]);
  // 30/11 Bruno/Bob: Nous opened a CLI pane and could not close it a minute later ("Space never prompted it: the operator works there").
  const cli = (pane: object) => ({ ...pane, mode: "TERMINAL", terminalRuntimeId: "cli:claude" }) as never;
  const [nous] = (await open("nous:turn_2:call_1")).data, [operator] = (await open("control_open_x")).data;
  expect([operatorPaneReason(cli(nous!)), operatorPaneReason(cli(operator!))]).toEqual([null, expect.stringContaining("Space never prompted it")]);
});
