import { describe, expect, it, vi } from "vitest";
import { createRoomCliControl } from "../src/room-cli-control.js";
import { roomPromptFingerprint } from "../src/room-terminal-screen.js";

const pane = { id: "pane:one", roomId: "room:one", mode: "TERMINAL", terminalRuntimeId: "cli:codex", title: "One", isClosed: false };
const session = { sessionId: "cli:one", runtimeId: "cli:codex", purpose: "NORMAL", status: "RUNNING" };

function fixture(screens: string[], stored: Record<string, unknown> = pane, terminal: { queue?: () => Promise<void>; observe?: () => Promise<void>; input?: (signal?: AbortSignal) => Promise<void> } = {}) {
  let revision = 0;
  const sent: string[] = [];
  const waits: unknown[] = [];
  const reportWatchdog = vi.fn();
  const control = createRoomCliControl({
    store: {
      getPane: async () => stored,
      getActivePaneCliSession: async () => session,
      listPaneCliSessions: async () => [session]
    } as never,
    reportWatchdog,
    cliTerminalManager: {
      runSerializedTerminalMutation: async (_id: string, run: () => Promise<unknown>) => { await terminal.queue?.(); return run(); },
      observeRoomScreen: async () => { await terminal.observe?.(); return { text: screens[Math.min(revision, screens.length - 1)]!, revision }; },
      observeRoomScreenUndimmed: async () => screens[Math.min(revision, screens.length - 1)]!,
      // sendInput(session, data, trace, marker, key, waitForComposer, signal)
      sendInput: async (_id: string, data: string, ...rest: unknown[]) => { waits.push(rest[3]); await terminal.input?.(rest[4] as AbortSignal | undefined); sent.push(data); revision++; }
    } as never,
    cliRuntimeRegistryCache: { read: vi.fn() } as never,
    assertPaneCliRuntimeEnabled: async () => undefined,
    readPaneCliModelSettings: vi.fn(async () => null),
    readPaneOpenCodeModelSettings: vi.fn(),
    resolveOpenCodeServerControl: vi.fn(),
    readPaneNativeModelSettings: vi.fn(async () => null),
    loadNativeCliModels: vi.fn() as never,
    antigravityUsageProvider: vi.fn(),
    recordClaudeNativeRef: vi.fn() as never
  });
  return { control, sent, waits, reportWatchdog };
}

describe("room CLI control", () => {
  it("a recovery capability can submit only continue at the same empty fingerprint, after its final claim", async () => {
    const screen = "────\n❯ \n────", ask = (answer: string) => ({ type: "cli_command" as const, paneId: pane.id, answer, submit: true, when: "NOW" as const,
      expectedSessionId: session.sessionId, expectedPromptFingerprint: roomPromptFingerprint(screen) });
    const ready = fixture([screen, "working", "working"]), claim = vi.fn(async () => { expect(ready.sent).toEqual([]); });
    await ready.control.commandRoomCli(pane as never, ask("continue"), "quota:test", claim);
    expect(claim).toHaveBeenCalledTimes(1); expect(ready.sent).toHaveLength(2); expect(ready.sent[0]).toContain("continue");
    for (const [current, text] of [[screen, "different work"], ["────\n❯ operator draft\n────", "continue"]]) {
      const f = fixture([current!]); await expect(f.control.commandRoomCli(pane as never, ask(text!), "quota:test", claim)).rejects.toThrow(); expect(f.sent).toEqual([]);
    }
    const f = fixture([screen]); await expect(f.control.commandRoomCli(pane as never, ask("continue"), "quota:test", async () => { throw new Error("turn changed"); })).rejects.toThrow(); expect(f.sent).toEqual([]);
  });
  it("an Azure Codex pane's 429 is no usage limit, so the Room Agent can continue it at its prompt (17/12 Bruno/Hugo)", async () => {
    const screen = "■ exceeded retry limit, last status: 429 Too Many Requests. Try again at 2026-12-16 15:30:47 UTC.\n\n› Ask Codex to do anything\n";
    expect((await fixture([screen]).control.inspectRoomCli(pane as never, { fresh: true })).usageLimited).toBe(true);
    Object.assign(session, { accountProfileId: "space-gateway-azure" });
    try { expect((await fixture([screen]).control.inspectRoomCli(pane as never, { fresh: true })).usageLimited).toBe(false); }
    finally { delete (session as Record<string, unknown>).accountProfileId; }
  });
  it("records a public install's OpenCode pane session as its nativeTaskRef, read once from the CLI container", async () => {
    const openCodePane = { ...pane, terminalRuntimeId: "cli:opencode" };
    const openCodeSession = { ...session, runtimeId: "cli:opencode", cliTaskRevisionId: "rev:one" };
    const updates: unknown[] = [];
    const readOpenCodeSessionRef = vi.fn(async () => "ses_abc123");
    const control = createRoomCliControl({
      store: {
        getActivePaneCliSession: async () => openCodeSession,
        getCliTaskRevision: async () => ({ revisionId: "rev:one", nativeTaskRef: null }),
        updateCliTaskRevision: async (...args: unknown[]) => { updates.push(args); }
      } as never,
      cliTerminalManager: { observeRoomScreen: async () => ({ text: "" }) } as never,
      cliRuntimeRegistryCache: { read: vi.fn() } as never,
      assertPaneCliRuntimeEnabled: async () => undefined,
      readPaneCliModelSettings: vi.fn(),
      readPaneOpenCodeModelSettings: vi.fn(),
      resolveOpenCodeServerControl: async () => { throw new Error("no control file in the core container"); },
      readPaneNativeModelSettings: vi.fn(),
      loadNativeCliModels: vi.fn() as never,
      antigravityUsageProvider: vi.fn(),
      recordClaudeNativeRef: vi.fn() as never,
      readOpenCodeSessionRef
    });
    expect((await control.inspectRoomCli(openCodePane as never, { fresh: true })).nativeTaskRef).toBe("ses_abc123");
    expect((await control.inspectRoomCli(openCodePane as never, { fresh: true })).nativeTaskRef).toBe("ses_abc123");
    expect(readOpenCodeSessionRef).toHaveBeenCalledTimes(1);
    expect(updates).toEqual([["rev:one", { nativeTaskRef: "ses_abc123" }, "trace:opencode-native-ref"]]);
  });

  it("a public install's OpenCode pane is ready at its empty composer, sidebar and all, and never while it works or holds a draft (rc3 Windows 17/12)", async () => {
    const main = (text: string, side = "") => `${text.padEnd(96)}      ${side}`.trimEnd();
    const screen = (above: string, footer = "15.9K (8%)  ctrl+p commands") => [
      main("  ┃  Create a file named hello.md with one line that describes this project.", "⬖ Getting started"),
      main("     Build · Big Pickle · 9.3s · 21.0 tok/s", "OpenCode includes free models so"),
      main(above, "Connect provider        /connect"),
      main("  ┃  Build · Big Pickle OpenCode"),
      `  ╹${"▀".repeat(93)}`,
      `  /workspaces/room-9nO_uCJUQYaW${" ".repeat(38)}${footer}   /workspaces/room-9nO_uCJUQYaW`
    ].join("\n");
    const inspect = async (text: string) => createRoomCliControl({
      store: { getActivePaneCliSession: async () => ({ ...session, runtimeId: "cli:opencode" }) } as never,
      cliTerminalManager: { observeRoomScreen: async () => ({ text }) } as never,
      cliRuntimeRegistryCache: { read: vi.fn() } as never,
      assertPaneCliRuntimeEnabled: async () => undefined,
      readPaneCliModelSettings: vi.fn(),
      readPaneOpenCodeModelSettings: vi.fn(),
      resolveOpenCodeServerControl: async () => { throw new Error("no control file in the core container"); },
      readPaneNativeModelSettings: vi.fn(),
      loadNativeCliModels: vi.fn() as never,
      antigravityUsageProvider: vi.fn(),
      recordClaudeNativeRef: vi.fn() as never
    }).inspectRoomCli({ ...pane, terminalRuntimeId: "cli:opencode" } as never, { fresh: true });
    expect((await inspect(screen("  ┃"))).state).toBe("IDLE");
    expect((await inspect(screen("  ┃  half-typed draft"))).state).toBe("UNKNOWN");
    expect((await inspect(screen("  ┃", "⬝⬝⬝■ esc interrupt  ctrl+p commands"))).state).toBe("RUNNING");
  });

  it("acts only on an open AI terminal's current session", async () => {
    const { control } = fixture([""]);
    await expect(control.roomCliSession({ ...pane, mode: "BROWSER" } as never)).rejects.toThrow("Room CLI controls require an AI terminal.");
    await expect(control.roomCliSession({ ...pane, terminalRuntimeId: "cli:root" } as never)).rejects.toThrow("Room CLI controls require an AI terminal.");
    await expect(fixture([""], { ...pane, isClosed: true }).control.roomCliSession(pane as never)).rejects.toMatchObject({ message: "Reopen the pane before controlling its CLI.", holdCode: "PANE_CLOSED" });
    await expect(control.roomCliSession(pane as never, "cli:other")).rejects.toThrow("The target CLI session is unavailable or changed.");
    expect(await control.roomCliSession(pane as never, "cli:one")).toBe(session);
  });

  it("answers only the question that was inspected, and only a pane that waits", async () => {
    const { control, sent } = fixture(["Working on it…"]);
    await expect(control.commandRoomCli(pane as never, { answer: "1", expectedPromptFingerprint: "stale" } as never, "trace:one"))
      .rejects.toThrow("The pane's question changed since it was inspected");
    await expect(control.commandRoomCli(pane as never, { answer: "1" } as never, "trace:one")).rejects.toThrow("The pane is not waiting for an answer");
    expect(sent).toEqual([]);
  });

  it("reports a command the CLI rejected, and clears the pane's cached observation first", async () => {
    const { control } = fixture(["› ", "› /nope\nUnknown command: /nope"]);
    control.roomCliObservationCache.set(pane.id, { expires: Date.now() + 60_000, data: {} as never });
    await expect(control.commandRoomCli(pane as never, { command: "/nope" } as never, "trace:one")).rejects.toThrow("The CLI rejected the command.");
    expect(control.roomCliObservationCache.has(pane.id)).toBe(false);
  });

  // 4/11: a narrow Claude /model menu, scrolled past its title and hints, stayed open after a failed switch;
  // native_command "/model sonnet" then went into the menu as keys and its Enter picked the highlighted row.
  it("closes a native menu left open before it types a command, so the command arrives whole", async () => {
    const scrolledMenu = ["   ↓ 2. Opus                 Opus 5.5 ·", "                             Best for", "      … +3 models", "",
      "   ◐ Medium effort (default) ←/→ to", "   adjust                                 ↓"].join("\n");
    const { control, sent } = fixture([scrolledMenu, "────\n❯ \n────", "❯ /model sonnet", "  ⎿  Set model to Sonnet 5.5"]);
    await control.commandRoomCli(pane as never, { command: "/model sonnet" } as never, "trace:one");
    expect(sent).toEqual(["\u001b", "/model sonnet", "\r"]);
  });

  // 2/11 (load 45 on 24 cores): the 8 s counted the wait behind the pane's previous command, and a timeout pressed Ctrl+C and Esc into the CLI.
  it("gives a command its 8 s from when it starts, not from its wait in the pane's queue", async () => {
    vi.useFakeTimers();
    try {
      const { control, sent, reportWatchdog } = fixture(["› ", "› ok"], pane, { queue: () => new Promise((resolve) => setTimeout(resolve, 20_000)) });
      const answer = control.commandRoomCli(pane as never, { key: "ENTER" } as never, "trace:one");
      await vi.advanceTimersByTimeAsync(20_500);
      await expect(answer).resolves.toMatchObject({ key: "ENTER" });
      expect(sent).toEqual(["\r"]);
      expect(reportWatchdog).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops a command past 8 s without pressing anything into the CLI, and tells the room's watchdog", async () => {
    vi.useFakeTimers();
    let releaseRead!: () => void;
    const reading = new Promise<void>((resolve) => { releaseRead = resolve; });
    try {
      const { control, sent, reportWatchdog } = fixture(["› "], pane, { observe: () => reading });
      const answer = control.commandRoomCli(pane as never, { command: "/model" } as never, "trace:one");
      const failed = expect(answer).rejects.toThrow(/took over 8 s; it was stopped before its next step and nothing more was typed/);
      await vi.advanceTimersByTimeAsync(8_000);
      await failed;
      // The screen read returns late: the command types nothing, and no interrupt or Esc was ever sent.
      releaseRead();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sent).toEqual([]);
      expect(reportWatchdog).toHaveBeenCalledTimes(1);
      expect(reportWatchdog.mock.calls[0]![0]).toMatchObject({ type: "ROOM_WATCHDOG_ALERT", paneId: pane.id, payload: { kind: "ROOM_FREEZE_PREVENTED", started: true, command: "/model" } });
    } finally {
      releaseRead();
      vi.useRealTimers();
    }
  });

  // 5/12 Felix/Finn: "1" then Enter picked Cutover's row 1 and Enter then answered the unapproved Resize tab of the same form.
  it("types a digit alone into a numbered Claude Code menu, which picks the row by itself", async () => {
    const form = "☐ Cutover  ☐ Resize  ✔ Submit\nWhen?\n❯ 1. After the pre-copy\n  2. Now\nEnter to select · Tab/Arrow keys to navigate";
    Object.assign(session, { runtimeId: "cli:claude" });
    try {
      const claude = fixture([form, "☐ Resize\n❯ 1. Grow"]);
      await claude.control.commandRoomCli(pane as never, { answer: "1", expectedPromptFingerprint: roomPromptFingerprint(form) } as never, "trace:one");
      expect(claude.sent).toEqual(["1"]);
    } finally { Object.assign(session, { runtimeId: "cli:codex" }); }
    const codex = fixture([form, "next"]);
    await codex.control.commandRoomCli(pane as never, { answer: "1", expectedPromptFingerprint: roomPromptFingerprint(form) } as never, "trace:three");
    expect(codex.sent).toEqual(["1", "\r"]);
  });

  // 28/11 Nous Cloud box: Nous answered Bob's Gemini trust question; the answer waited for the composer that question holds back, and the
  // watchdog named the task title "Hygiene sweeps (Space)", which Nous read as another pane.
  it("types an answer without waiting for a composer, and names the pane as Nous knows it when the watchdog stops one", async () => {
    const question = "Do you trust this folder?\n● 1. Trust folder\n  2. Don't trust";
    const bob = { ...pane, paneName: "Bob", title: "Hygiene sweeps (Space)" };
    const { control, waits } = fixture([question, "› "], bob);
    await control.commandRoomCli(bob as never, { answer: "1", expectedPromptFingerprint: roomPromptFingerprint(question) } as never, "trace:one");
    expect(waits[0]).toBe("question");
    const long = fixture([question, question, "› "], bob, {});
    await long.control.commandRoomCli(bob as never, { answer: "Trust it", submit: true, expectedPromptFingerprint: roomPromptFingerprint(question) } as never, "trace:two").catch(() => undefined);
    expect(long.waits[0]).toBe("question");
    vi.useFakeTimers();
    try {
      const stuck = fixture([question], bob, { input: () => new Promise<void>(() => undefined) });
      const answer = stuck.control.commandRoomCli(bob as never, { answer: "1", expectedPromptFingerprint: roomPromptFingerprint(question) } as never, "trace:three");
      const failed = expect(answer).rejects.toThrow('the answer in pane "Bob · Hygiene sweeps (Space)" (pane:one, cli:codex) took over 8 s');
      await vi.advanceTimersByTimeAsync(8_000);
      await failed;
    } finally {
      vi.useRealTimers();
    }
  });

  // 7/11 Bruno/Kate: a scheduled task's prompt into a reopened OpenCode pane waited 45 s for its composer after the 8 s watchdog gave up,
  // holding the pane's lock, so the next tick's prompt queued behind it.
  it("ends a timed-out prompt's wait for the CLI's composer, so it no longer holds the pane's lock", async () => {
    vi.useFakeTimers();
    try {
      let waiting: AbortSignal | undefined;
      const input = (signal?: AbortSignal) => new Promise<void>((_, reject) => { waiting = signal; signal?.addEventListener("abort", () => reject(signal.reason)); });
      const { control, sent } = fixture(["› "], pane, { input });
      const answer = control.commandRoomCli(pane as never, { answer: "Run the daily check.", expectedPromptFingerprint: roomPromptFingerprint("› ") } as never, "trace:one");
      const failed = expect(answer).rejects.toThrow(/took over 8 s/);
      await vi.advanceTimersByTimeAsync(8_000);
      await failed;
      expect(waiting?.aborted).toBe(true);
      expect(sent).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a command that waited 30 s in the pane's queue: it never types once its turn comes", async () => {
    vi.useFakeTimers();
    try {
      const { control, sent, reportWatchdog } = fixture(["› "], pane, { queue: () => new Promise((resolve) => setTimeout(resolve, 40_000)) });
      const answer = control.commandRoomCli(pane as never, { command: "/model" } as never, "trace:one");
      const failed = expect(answer).rejects.toThrow(/waited 30 s behind the pane's previous command and was not typed/);
      await vi.advanceTimersByTimeAsync(30_000);
      await failed;
      await vi.advanceTimersByTimeAsync(15_000);
      expect(sent).toEqual([]);
      expect(reportWatchdog.mock.calls[0]![0]).toMatchObject({ payload: { started: false } });
    } finally {
      vi.useRealTimers();
    }
  });
});
