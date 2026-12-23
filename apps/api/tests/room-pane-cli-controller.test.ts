import { describe, expect, it, vi } from "vitest";
import { createRoomPaneCliController, OMP_FOLLOW_UP_ESCAPES_MS } from "../src/room-pane-cli-controller.js";
import { NativeResumeUnavailableError } from "../src/pane-cli-resume.js";
import { CliTaskNotResumableError } from "../src/unified-cli-task-registry.js";
import { SpaceConflictError } from "@space/runtime";
import { withHoldCode } from "@space/contracts";
const hostEnded = (id: string) => withHoldCode(Object.assign(new SpaceConflictError(`CLI host session ${id} is EXITED.`), { hostState: "EXITED" }), "CLI_ENDED");

const pane = { id: "pane:one", roomId: "room:one", mode: "TERMINAL", terminalRuntimeId: "cli:claude", title: "One", isClosed: false };
const opus = { id: "claude:opus", displayName: "Opus", supportedReasoningEfforts: ["high", "max"], defaultReasoningEffort: "high" };

function fixture(runtimeId: string, options: { native?: () => Promise<unknown>; observation?: Record<string, unknown>; active?: boolean; deps?: Record<string, unknown> } = {}) {
  const session = { sessionId: "cli:one", runtimeId, purpose: "NORMAL", status: "RUNNING", isActive: true, accountProfileId: "main" };
  const sent: string[] = [];
  const controller = createRoomPaneCliController({
    store: { getActivePaneCliSession: async () => (options.active ? session : null), listPaneCliSessions: async () => [] } as never,
    spaceAgentAdapter: {} as never,
    config: {} as never,
    cliTerminalManager: { sendInput: async (_id: string, data: string) => { sent.push(data); } } as never,
    cliRuntimeVisibility: { isEnabled: async () => true } as never,
    unifiedCliTaskRegistry: { getTask: vi.fn() } as never,
    assertNoManagedModelMutation: async () => undefined,
    claudeAccountSwitchDeps: {} as never,
    inspectRoomCli: async () => ({ nativeMode: null, ...options.observation }) as never,
    commandRoomCli: vi.fn() as never,
    roomCliSession: async () => session as never,
    roomCliObservationCache: new Map(),
    readPaneCliModelSettings: vi.fn() as never,
    readPaneNativeModelSettings: (options.native ?? (async () => { throw new Error("no catalog"); })) as never,
    applyNativePaneModel: vi.fn() as never,
    readPaneOpenCodeModelSettings: vi.fn() as never,
    applyOpenCodePaneSelection: vi.fn() as never,
    resolveOpenCodeServerControl: vi.fn() as never,
    resumePaneCliTask: vi.fn() as never,
    waitForCodexThreadSettings: vi.fn() as never,
    ...options.deps
  });
  return { controller, sent };
}
const configure = (runtimeId: string, action: Record<string, unknown>, options?: Parameters<typeof fixture>[1]) =>
  fixture(runtimeId, options).controller.configure(pane as never, { type: "configure_pane", paneId: pane.id, ...action } as never, "trace:one");

describe("room pane CLI controller", () => {
  it("reaches Antigravity's Plan with Shift+Tab, never with /plan, which starts a turn there (1.6.1)", async () => {
    const modes = ["accept-edits", "auto", "plan"];
    let at = 0;
    const commandRoomCli = vi.fn();
    await configure("cli:gemini", { nativeMode: "plan" }, { deps: { commandRoomCli, inspectRoomCli: async () => ({ nativeMode: modes[at], modes }),
      cliTerminalManager: { sendInput: async (_id: string, data: string) => { if (data === "\u001b[Z") at++; },
        observeRoomScreen: async () => ({ text: `>\n────\n? for shortcuts    ${modes[at]} · Gemini Helium · high` }) } } });
    expect(at).toBe(2);
    expect(commandRoomCli).not.toHaveBeenCalled();
  });

  it("leaves Oh My Pi's Plan with /plan until it is off, and Grok's with Shift+Tab, never /plan", async () => {
    const steps = ["plan", "paused", "build"];
    let at = 0;
    const omp = vi.fn(async () => { at++; });
    await configure("cli:omp", { nativeMode: "build" }, { deps: { commandRoomCli: omp, inspectRoomCli: async () => ({ nativeMode: steps[at], modes: ["build", "plan"] }) } });
    expect(omp).toHaveBeenCalledTimes(2);
    let plan = true;
    const grok = vi.fn();
    await configure("cli:grok", { nativeMode: "build" }, { deps: { commandRoomCli: grok, inspectRoomCli: async () => ({ nativeMode: plan ? "plan" : "build", modes: ["build", "plan"] }),
      cliTerminalManager: { sendInput: async () => { plan = false; }, observeRoomScreen: async () => ({ text: "│ ❯    │\n╰──── Grok 4.7 (high) · always-approve ─╯\n" }) } } });
    expect(plan).toBe(false);
    expect(grok).not.toHaveBeenCalled();
  });

  it("switches accounts only on Gemini and Claude Code panes", async () => {
    await expect(configure("cli:codex", { accountProfileId: "work" })).rejects.toThrow("Account profile switching is supported on Gemini and Claude Code panes.");
  });

  it("accepts the Space Gateway profile, which lives in no profile folder (18/11 ×12), and still names an unknown one", async () => {
    await expect(configure("cli:gemini", { accountProfileId: "nope" })).rejects.toThrow('Antigravity account profile "nope" is not found.');
    await expect(configure("cli:gemini", { accountProfileId: "space-gateway" })).rejects.not.toThrow("is not found");
  });

  it("never opens Claude's /model menu: it names what blocks the switch instead", async () => {
    await expect(configure("cli:claude", { modelId: "opus" })).rejects.toThrow("The Claude model catalog is unavailable; try again shortly.");
    const working = async () => ({ models: [opus], isTurnActive: true, current: null });
    await expect(configure("cli:claude", { modelId: "opus" }, { native: working })).rejects.toThrow("Claude is working; change its model after the current turn.");
    const idle = async () => ({ models: [opus], isTurnActive: false, current: null });
    await expect(configure("cli:claude", { modelId: "gpt-9" }, { native: idle })).rejects.toThrow('"gpt-9" is no Claude model: Claude offers claude:opus (high/max).');
    // R74 (2026-11-05 REVIEW): an effort the family lacks is named too.
    await expect(configure("cli:claude", { modelId: "opus", reasoningEffort: "minimal" }, { native: idle })).rejects.toThrow('claude:opus has no effort "minimal": Claude offers');
  });

  it("never falls through to blind /model search on Gemini or a loaded native catalog (22/11 pane:sh994CSitcEw)", async () => {
    const commandRoomCli = vi.fn();
    const neon = { id: "gemini-4-neon", displayName: "Gemini 4 Neon", supportedReasoningEfforts: ["low", "high"], defaultReasoningEffort: "high" };
    await expect(configure("cli:gemini", { modelId: "claude-opus-5-5" }, { deps: { commandRoomCli } }))
      .rejects.toThrow("The Gemini model catalog is unavailable; try again shortly.");
    const working = async () => ({ models: [neon], isTurnActive: true, current: null });
    await expect(configure("cli:gemini", { modelId: "gemini-4-neon" }, { native: working, deps: { commandRoomCli } }))
      .rejects.toThrow("Wait for this CLI turn to finish before changing models.");
    const idle = async () => ({ models: [neon], isTurnActive: false, current: null });
    await expect(configure("cli:gemini", { modelId: "claude-opus-5-5" }, { native: idle, deps: { commandRoomCli } }))
      .rejects.toThrow('"claude-opus-5-5" is not available in the CLI\'s current model menu: this CLI offers gemini-4-neon (low/high).');
    await expect(configure("cli:gemini", { modelId: "gemini-4-neon", reasoningEffort: "max" }, { native: idle, deps: { commandRoomCli } }))
      .rejects.toThrow('gemini-4-neon has no effort "max" in the CLI\'s current model menu: this CLI offers gemini-4-neon (low/high).');
    expect(commandRoomCli).not.toHaveBeenCalled();
  });

  it("changes a native mode only to one the CLI advertises and only from a mode it can see", async () => {
    await expect(configure("cli:claude", { nativeMode: "yolo" }, { observation: { nativeMode: "default", modes: ["default", "plan"] } }))
      .rejects.toThrow("The requested mode is not advertised by this CLI.");
    const hidden = fixture("cli:claude", { observation: { nativeMode: null, modes: ["default", "auto"] } });
    await expect(hidden.controller.configure(pane as never, { type: "configure_pane", paneId: pane.id, nativeMode: "auto" } as never, "trace:one"))
      .rejects.toThrow("The current native mode is not visible; inspect the CLI menu before switching.");
    expect(hidden.sent).toEqual([]);
  });

  it("stops an OMP turn, not only its pty command: Escape, then follow-ups after the command overlay closes (step 9, 3/11)", async () => {
    vi.useFakeTimers();
    try {
      const omp = fixture("cli:omp", { active: true });
      const stop = omp.controller.interrupt({ ...pane, terminalRuntimeId: "cli:omp" } as never, "trace:one");
      await vi.advanceTimersByTimeAsync(0);
      expect(omp.sent).toEqual(["\u001b"]);
      await vi.advanceTimersByTimeAsync(OMP_FOLLOW_UP_ESCAPES_MS[0]);
      expect(omp.sent).toEqual(["\u001b", "\u001b"]);
      await vi.advanceTimersByTimeAsync(OMP_FOLLOW_UP_ESCAPES_MS[1] - OMP_FOLLOW_UP_ESCAPES_MS[0]);
      await expect(stop).resolves.toMatchObject({ interrupted: true });
      expect(omp.sent).toEqual(["\u001b", "\u001b", "\u001b"]);
      // Two Escapes within 500 ms open OMP's rewind selector at an idle composer.
      expect(Math.min(OMP_FOLLOW_UP_ESCAPES_MS[0], OMP_FOLLOW_UP_ESCAPES_MS[1] - OMP_FOLLOW_UP_ESCAPES_MS[0])).toBeGreaterThan(500);
      const claude = fixture("cli:claude", { active: true });
      await claude.controller.interrupt(pane as never, "trace:one");
      expect(claude.sent).toEqual(["\u001b"]);
    } finally { vi.useRealTimers(); }
  });

  it("stopping a pane whose host session already ended is done, not a failure (slice 23)", async () => {
    const ended = (error: Error) => fixture("cli:claude", { active: true, deps: {
      cliTerminalManager: { sendInput: async () => { throw error; } } } }).controller;
    await expect(ended(hostEnded("cli:one")).interrupt(pane as never, "trace:one"))
      .resolves.toEqual({ sessionId: "cli:one", interrupted: false, state: "EXITED" });
    await expect(ended(new SpaceConflictError("The target CLI session is unavailable or changed.")).interrupt(pane as never, "trace:one")).rejects.toThrow("unavailable");
  });

  it("starting a pane whose stored host session already ended starts a new one (Mail health check 17×/7 d to 7/12)", async () => {
    const starts = (errors: Error[]) => {
      const ensurePaneControlReady = vi.fn(async () => { const error = errors.shift(); if (error) throw error; return { sessionId: "cli:new", status: "RUNNING" }; });
      return { ensurePaneControlReady, controller: fixture("cli:claude", { deps: { cliTerminalManager: { ensurePaneControlReady } } }).controller };
    };
    const ended = starts([hostEnded("cli:old")]);
    await expect(ended.controller.start(pane as never, "trace:one")).resolves.toEqual({ sessionId: "cli:new", state: "RUNNING" });
    expect(ended.ensurePaneControlReady).toHaveBeenCalledTimes(2);
    const other = starts([new SpaceConflictError("The target CLI session is unavailable or changed.")]);
    await expect(other.controller.start(pane as never, "trace:one")).rejects.toThrow("unavailable");
    expect(other.ensurePaneControlReady).toHaveBeenCalledTimes(1);
  });

  it("resumes a Codex pane only with a task to resume", async () => {
    const { controller } = fixture("cli:codex");
    await expect(controller.resume({ ...pane, terminalRuntimeId: "cli:codex" } as never, undefined, "trace:one"))
      .rejects.toThrow("Inspect task history and choose an existing native task to resume.");
    // Nothing to resume: Space Control's restart and reopen start a fresh session on this error (2/11).
    await expect(controller.resume({ ...pane, terminalRuntimeId: "cli:codex" } as never, undefined, "trace:one")).rejects.toBeInstanceOf(CliTaskNotResumableError);
  });

  // ADAPTER-013 (live 4/11): without a recorded reference Space typed /resume into Hermes and OMP, found no task by its title
  // and left the pane on the menu.
  it("resumes Hermes and OMP without a recorded reference in a fresh session, never through /resume", async () => {
    const source = { taskId: "cli_task:old", title: "Old task", session: { roomId: pane.roomId, sessionId: "cli:old" } };
    for (const runtimeId of ["cli:hermes", "cli:omp", "cli:claude"]) {
      const target = { ...pane, terminalRuntimeId: runtimeId };
      const unavailable = new NativeResumeUnavailableError("This task cannot resume here.");
      const resumePaneCliTask = vi.fn(async (_pane: unknown, _input: unknown, _trace: string, _request: unknown, requireNative: boolean) => {
        if (requireNative) throw unavailable;
        return { pane: target, mode: "SPACE_FALLBACK" };
      });
      const commandRoomCli = vi.fn(async () => ({ sessionId: "cli:live" }));
      const deps = { resumePaneCliTask, commandRoomCli, unifiedCliTaskRegistry: { getTask: async () => source },
        cliTerminalManager: { ensurePaneControlReady: async () => ({ sessionId: "cli:live", status: "RUNNING" }) } };
      const { controller } = fixture(runtimeId, { deps });
      const resumed = await controller.resume(target as never, source.taskId, "trace:one");
      const none = await fixture(runtimeId, { deps: { ...deps, commandRoomCli: vi.fn(async () => ({})) } }).controller.resume(target as never, undefined, "trace:one");
      if (runtimeId === "cli:claude") {
        // Claude's /resume picker lists the task by its title, so it stays the fallback there.
        expect(resumed).toMatchObject({ phase: "NATIVE_RESUME_MENU" });
        expect(commandRoomCli).toHaveBeenCalledWith(target, expect.objectContaining({ command: "/resume", selection: "Old task" }), "trace:one");
        continue;
      }
      expect(resumed).toEqual({ paneId: pane.id, sessionId: "cli:live", mode: "SPACE_FALLBACK", state: "RUNNING" });
      expect(resumePaneCliTask).toHaveBeenCalledWith(target, { taskId: source.taskId }, "trace:one", undefined, false);
      expect(none).toEqual({ paneId: pane.id, sessionId: "cli:live", state: "RUNNING" });
      expect(commandRoomCli).not.toHaveBeenCalled();
    }
  });
});
