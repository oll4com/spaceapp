import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CliHostError,
  CliHostSessionRegistry,
  consumeHiddenEcho,
  CLI_UPLOAD_PATH_HOLD_MS,
  CLI_UPLOAD_WRAPPED_PATH_PATTERN,
  maskUploadPaths,
  resolveCliHostInactiveSessionMs,
  uploadPathHoldStart,
  type CliHostIdentity,
  type CliHostPty,
  type CliHostSpawnSpec
} from "../src/index.js";

class FakeProcesses {
  private readonly alive = new Set<number>();
  readonly signals: Array<{ pid: number; signal: NodeJS.Signals | 0 }> = [];
  private readonly survivesSignal: (signal: NodeJS.Signals | 0) => boolean;

  constructor(options: { survivesSignal?: (signal: NodeJS.Signals | 0) => boolean } = {}) {
    this.survivesSignal = options.survivesSignal ?? (() => false);
  }

  register(pid: number) {
    this.alive.add(pid);
  }

  readonly killProcess = (pid: number, signal: NodeJS.Signals | 0): void => {
    this.signals.push({ pid, signal });
    const target = Math.abs(pid);
    if (signal === 0) {
      if (this.alive.has(target)) return;
      const error = new Error("ESRCH") as NodeJS.ErrnoException;
      error.code = "ESRCH";
      throw error;
    }
    if (!this.alive.has(target)) return;
    if (this.survivesSignal(signal)) return;
    this.alive.delete(target);
  };
}

let fakePidCounter = 4242;

class FakePty implements CliHostPty {
  readonly pid: number;
  readonly writes: string[] = [];
  readonly resizes: Array<{ cols: number; rows: number }> = [];
  killed = false;
  private dataListener: ((data: string) => void) | null = null;
  private exitListener: ((event: { exitCode: number; signal?: number }) => void) | null = null;
  private readonly killFiresExit: boolean;

  constructor(processes?: FakeProcesses, options: { killFiresExit?: boolean } = {}) {
    this.pid = fakePidCounter++;
    this.killFiresExit = options.killFiresExit ?? true;
    processes?.register(this.pid);
  }

  write(data: string) {
    this.writes.push(data);
  }

  resize(cols: number, rows: number) {
    this.resizes.push({ cols, rows });
  }

  kill() {
    this.killed = true;
    if (this.killFiresExit) this.exitListener?.({ exitCode: 0, signal: 15 });
  }

  onData(listener: (data: string) => void) {
    this.dataListener = listener;
  }

  onExit(listener: (event: { exitCode: number; signal?: number }) => void) {
    this.exitListener = listener;
  }

  emitData(data: string) {
    this.dataListener?.(data);
  }
}

const identity: CliHostIdentity = {
  cliSessionId: "cli_session:alpha",
  paneId: "pane:alpha",
  roomId: "room:alpha",
  runtimeId: "cli:codex",
  codexThreadId: null,
  modelId: "gpt-5.6-sol",
  reasoningEffort: "max"
};

const spawnSpec: CliHostSpawnSpec = {
  command: "/opt/spaceapp/bin/codex-vscode-parity",
  args: ["--model", "gpt-5.6-sol", "--no-alt-screen"],
  cwd: "/etc",
  env: { SPACE_CLI_SESSION_ID: identity.cliSessionId },
  cols: 100,
  rows: 30
};

afterEach(() => vi.unstubAllEnvs());

describe("CliHostSessionRegistry", () => {
  it("keeps detached-session reaping disabled unless an inactivity lease is explicitly configured", async () => {
    vi.stubEnv("SPACE_CLI_HOST_INACTIVE_SESSION_MS", "");
    expect(resolveCliHostInactiveSessionMs(undefined)).toBeNull();
    expect(resolveCliHostInactiveSessionMs("")).toBeNull();
    expect(resolveCliHostInactiveSessionMs("not-a-duration")).toBeNull();
    expect(resolveCliHostInactiveSessionMs("7200000")).toBe(7_200_000);

    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({ spawn: async () => pty });
    const attached = await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    registry.detach(identity, attached.attachmentId, 1_000);

    expect(registry.reapInactiveSessions(7_201_000, 7_200_000)).toEqual([]);
    expect(pty.killed).toBe(false);
  });

  it("reserves a CLI session before spawning so concurrent attaches create one PTY", async () => {
    const pty = new FakePty();
    const spawn = vi.fn(async () => {
      await Promise.resolve();
      return pty;
    });
    const registry = new CliHostSessionRegistry({ spawn });

    const [first, second] = await Promise.all([
      registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 }),
      registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 })
    ]);

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(first.session.pid).toBe(pty.pid);
    expect(second.session.generationId).toBe(first.session.generationId);
    expect(first.attachmentId).not.toBe(second.attachmentId);
  });

  it("detaches transports without killing the host-owned PTY", async () => {
    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({ spawn: async () => pty });
    const attached = await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });

    registry.detach(identity, attached.attachmentId, 1_000);

    expect(pty.killed).toBe(false);
    expect(registry.inspect(identity)?.attachmentCount).toBe(0);
    expect(registry.inspect(identity)?.detachedAt).toBe("1970-01-01T00:00:01.000Z");
    expect(registry.inspect(identity)?.status).toBe("RUNNING");
  });

  it("manually reaps only sessions detached for the fixed five-minute grace period", async () => {
    const processes = new FakeProcesses();
    const eligiblePty = new FakePty(processes);
    const recentPty = new FakePty(processes);
    const attachedPty = new FakePty(processes);
    const ptys = [eligiblePty, recentPty, attachedPty];
    const registry = new CliHostSessionRegistry({
      spawn: async () => ptys.shift() as FakePty,
      killProcess: processes.killProcess
    });
    const eligibleIdentity = { ...identity, cliSessionId: "cli_session:eligible", paneId: "pane:eligible" };
    const recentIdentity = { ...identity, cliSessionId: "cli_session:recent", paneId: "pane:recent" };
    const attachedIdentity = { ...identity, cliSessionId: "cli_session:attached", paneId: "pane:attached" };
    const eligible = await registry.attach({ identity: eligibleIdentity, spawn: spawnSpec, afterSequence: -1 });
    const recent = await registry.attach({ identity: recentIdentity, spawn: spawnSpec, afterSequence: -1 });
    await registry.attach({ identity: attachedIdentity, spawn: spawnSpec, afterSequence: -1 });

    registry.detach(eligibleIdentity, eligible.attachmentId, 1_000);
    registry.detach(recentIdentity, recent.attachmentId, 1_001);

    expect(registry.reapDetachedSessions(301_000)).toMatchObject({
      killedSessions: [expect.objectContaining({ cliSessionId: eligibleIdentity.cliSessionId, attachmentCount: 0 })],
      skippedCount: 2
    });
    expect(eligiblePty.killed).toBe(true);
    expect(recentPty.killed).toBe(false);
    expect(attachedPty.killed).toBe(false);
    expect(registry.reapDetachedSessions(301_000)).toEqual({ killedSessions: [], skippedCount: 2 });
  });

  it("reaps only running sessions detached from every room for the inactivity lease", async () => {
    vi.stubEnv("SPACE_CLI_HOST_INACTIVE_SESSION_MS", "7200000");
    const processes = new FakeProcesses();
    const inactivePty = new FakePty(processes);
    const attachedPty = new FakePty(processes);
    const reattachedPty = new FakePty(processes);
    const ptys = [inactivePty, attachedPty, reattachedPty];
    const registry = new CliHostSessionRegistry({
      spawn: async () => ptys.shift() as FakePty,
      killProcess: processes.killProcess
    });
    const detachedAtMs = 1_000;
    const inactiveForMs = 2 * 60 * 60_000;
    const inactive = await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    const attachedIdentity = { ...identity, cliSessionId: "cli_session:attached", paneId: "pane:attached" };
    await registry.attach({ identity: attachedIdentity, spawn: spawnSpec, afterSequence: -1 });
    const reattachedIdentity = { ...identity, cliSessionId: "cli_session:reattached", paneId: "pane:reattached" };
    const reattached = await registry.attach({ identity: reattachedIdentity, spawn: spawnSpec, afterSequence: -1 });

    registry.detach(identity, inactive.attachmentId, detachedAtMs);
    registry.detach(reattachedIdentity, reattached.attachmentId, detachedAtMs);
    expect(registry.reapInactiveSessions(detachedAtMs + inactiveForMs - 1, inactiveForMs)).toEqual([]);

    const restored = await registry.attach({ identity: reattachedIdentity, afterSequence: -1 });
    registry.detach(reattachedIdentity, restored.attachmentId, detachedAtMs + inactiveForMs - 1);
    expect(registry.reapInactiveSessions(detachedAtMs + inactiveForMs, inactiveForMs)).toEqual([identity.cliSessionId]);

    expect(inactivePty.killed).toBe(true);
    expect(attachedPty.killed).toBe(false);
    expect(reattachedPty.killed).toBe(false);
  });

  it("rejects any immutable identity mismatch without attaching or replacing the session", async () => {
    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({ spawn: async () => pty });
    await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });

    await expect(
      registry.attach({
        identity: { ...identity, paneId: "pane:wrong" },
        spawn: spawnSpec,
        afterSequence: -1
      })
    ).rejects.toMatchObject<CliHostError>({ code: "CLI_HOST_IDENTITY_MISMATCH" });
    expect(registry.inspect(identity)?.attachmentCount).toBe(1);
    expect(pty.killed).toBe(false);
  });

  it("replays monotonic output after reconnect without gaps or duplicate sequences", async () => {
    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({ spawn: async () => pty, outputBufferBytes: 1024 });
    const first = await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    pty.emitData("one");
    pty.emitData("two");
    registry.detach(identity, first.attachmentId);
    pty.emitData("three");

    const second = await registry.attach({ identity, afterSequence: 0 });

    expect(second.replay.map((event) => [event.sequence, event.data])).toEqual([
      [1, "two"],
      [2, "three"]
    ]);
    expect(second.session.nextOutputSequence).toBe(3);
  });

  it("holds mostly-ASCII output with a glyph as UTF-8 bytes and replays the same strings", async () => {
    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({ spawn: async () => pty, outputBufferBytes: 4096 });
    const first = await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    const mixed = `\u2022 ${"ok apps/api/tests/example.test.ts 340ms\r\n".repeat(20)}`;
    const box = `\u256d${"\u2500".repeat(78)}\u256e\r\n`;
    const latin = "caf\u00e9 ok\r\n";
    for (const data of [mixed, box, latin]) pty.emitData(data);
    registry.detach(identity, first.attachmentId);

    type Buffered = { outputBuffer: Array<{ data: string | Buffer }>; outputBufferBytes: number };
    const managed = (registry as unknown as { resolvedSessions: Map<string, Buffered> }).resolvedSessions.get(identity.cliSessionId)!;
    expect(managed.outputBuffer.map((event) => Buffer.isBuffer(event.data))).toEqual([true, false, false]);
    const utf8 = (data: string) => Buffer.byteLength(data, "utf8");
    expect(managed.outputBufferBytes).toBe(utf8(mixed) + utf8(box) + utf8(latin));

    const second = await registry.attach({ identity, afterSequence: -1 });
    expect(second.replay.map((event) => event.data)).toEqual([mixed, box, latin]);

    for (let i = 0; i < 4; i++) pty.emitData(mixed);
    expect(managed.outputBufferBytes).toBe(managed.outputBuffer.reduce((sum, event) => sum + utf8(event.data.toString()), 0));
    expect(managed.outputBufferBytes).toBeLessThanOrEqual(4096);
    pty.kill();
    expect(managed.outputBufferBytes).toBe(managed.outputBuffer.reduce((sum, event) => sum + utf8(event.data.toString()), 0));
  });

  it("replays an emoji cut by the 8,000-char split unchanged", async () => {
    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({ spawn: async () => pty });
    await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    const data = `\u2022 ${"x".repeat(7_997)}\u{1f600} done\r\n`;
    pty.emitData(data);

    const replay = (await registry.attach({ identity, afterSequence: -1 })).replay.map((event) => event.data);
    expect(replay).toHaveLength(2);
    expect(replay.join("")).toBe(data);
  });

  it("deduplicates identified input in the independent host across API attachments", async () => {
    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({ spawn: async () => pty });
    const first = await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });

    const accepted = await registry.input(identity, first.attachmentId, "finish once\r", "visible", "room-action:one");
    registry.detach(identity, first.attachmentId);
    const recovered = await registry.attach({ identity, afterSequence: -1 });
    const duplicate = await registry.input(identity, recovered.attachmentId, "finish once\r", "visible", "room-action:one");

    expect(accepted).toMatchObject({ accepted: true, acceptedAtMs: expect.any(Number) });
    expect(duplicate).toEqual({ accepted: false, acceptedAtMs: accepted.acceptedAtMs });
    expect(pty.writes).toEqual(["finish once\r"]);
    await expect(
      registry.input(identity, recovered.attachmentId, "different work\r", "visible", "room-action:one")
    ).rejects.toMatchObject<CliHostError>({ code: "CLI_HOST_IDEMPOTENCY_CONFLICT" });
  });

  it("terminates only the exact identified CLI session", async () => {
    const processes = new FakeProcesses();
    const firstPty = new FakePty(processes);
    const secondPty = new FakePty(processes);
    const secondIdentity = {
      ...identity,
      cliSessionId: "cli_session:beta",
      paneId: "pane:beta"
    };
    const ptys = [firstPty, secondPty];
    const registry = new CliHostSessionRegistry({
      spawn: async () => ptys.shift() as FakePty,
      killProcess: processes.killProcess
    });
    await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    await registry.attach({ identity: secondIdentity, spawn: spawnSpec, afterSequence: -1 });

    const terminated = registry.terminate(identity);

    expect(terminated).toBe(true);
    expect(firstPty.killed).toBe(true);
    expect(secondPty.killed).toBe(false);
    expect(registry.inspect(secondIdentity)?.status).toBe("RUNNING");
  });

  it("reconciles running sessions whose process died without a PTY exit event and counts them as cleaned", async () => {
    const processes = new FakeProcesses();
    const zombiePty = new FakePty();
    const livePty = new FakePty(processes);
    const ptys = [zombiePty, livePty];
    const registry = new CliHostSessionRegistry({
      spawn: async () => ptys.shift() as FakePty,
      killProcess: processes.killProcess
    });
    const zombieIdentity = { ...identity, cliSessionId: "cli_session:zombie", paneId: "pane:zombie" };
    const zombie = await registry.attach({ identity: zombieIdentity, spawn: spawnSpec, afterSequence: -1 });
    await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    registry.detach(zombieIdentity, zombie.attachmentId, 1_000);

    const result = registry.reapDetachedSessions(301_000);

    expect(result.killedSessions.map((session) => session.cliSessionId)).toContain(zombieIdentity.cliSessionId);
    expect(registry.inspect(zombieIdentity)).toMatchObject({
      status: "EXITED",
      statusReason: "CLI process is no longer alive; the PTY exit event was missed."
    });
    expect(zombiePty.killed).toBe(false);
    expect(livePty.killed).toBe(false);
    expect(processes.signals.filter((entry) => entry.signal !== 0)).toEqual([]);
  });

  it("escalates the kill through pty kill, SIGTERM and the process-group SIGKILL", async () => {
    const processes = new FakeProcesses({ survivesSignal: (signal) => signal !== "SIGKILL" });
    const pty = new FakePty(processes);
    const registry = new CliHostSessionRegistry({
      spawn: async () => pty,
      killProcess: processes.killProcess
    });
    const attached = await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    registry.detach(identity, attached.attachmentId, 1_000);

    const result = registry.reapDetachedSessions(301_000);

    expect(result.killedSessions).toHaveLength(1);
    expect(pty.killed).toBe(true);
    expect(processes.signals.map((entry) => entry.signal).filter((signal) => signal !== 0)).toEqual(["SIGTERM", "SIGKILL"]);
    expect(processes.signals[4]?.pid).toBe(-pty.pid);
    expect(registry.inspect(identity)?.status).toBe("EXITED");
  });

  it("falls back to the single-pid SIGKILL when the process group is unavailable", async () => {
    const groupUnavailable = (pid: number, signal: NodeJS.Signals | 0) => {
      if (signal !== "SIGKILL") return;
      if (pid < 0) throw new Error("ESRCH");
    };
    const processes = new FakeProcesses({ survivesSignal: (signal) => signal !== "SIGKILL" });
    const killProcess = (pid: number, signal: NodeJS.Signals | 0) => {
      groupUnavailable(pid, signal);
      processes.killProcess(pid, signal);
    };
    const pty = new FakePty(processes);
    const registry = new CliHostSessionRegistry({ spawn: async () => pty, killProcess });
    const attached = await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    registry.detach(identity, attached.attachmentId, 1_000);

    const result = registry.reapDetachedSessions(301_000);

    expect(result.killedSessions).toHaveLength(1);
    expect(processes.signals.map((entry) => entry.signal).filter((signal) => signal !== 0)).toEqual(["SIGTERM", "SIGKILL"]);
    expect(processes.signals[4]?.pid).toBe(pty.pid);
  });

  it("never leaves a surviving session termination-stuck so a later Clean retries it", async () => {
    const processes = new FakeProcesses({ survivesSignal: () => true });
    const pty = new FakePty(processes, { killFiresExit: false });
    const registry = new CliHostSessionRegistry({
      spawn: async () => pty,
      killProcess: processes.killProcess
    });
    const attached = await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    registry.detach(identity, attached.attachmentId, 1_000);

    const first = registry.reapDetachedSessions(301_000);
    const second = registry.reapDetachedSessions(302_000);

    expect(first).toEqual({ killedSessions: [], skippedCount: 1 });
    expect(second).toEqual({ killedSessions: [], skippedCount: 1 });
    expect(pty.killed).toBe(true);
    expect(processes.signals.filter((entry) => entry.signal === "SIGTERM")).toHaveLength(2);
    expect(registry.inspect(identity)?.status).toBe("RUNNING");
  });

  it("sweep reconciles dead running sessions and prunes exited sessions past the retention window", async () => {
    const processes = new FakeProcesses();
    const zombiePty = new FakePty();
    const exitedPty = new FakePty(processes);
    const livePty = new FakePty(processes);
    const ptys = [zombiePty, exitedPty, livePty];
    const registry = new CliHostSessionRegistry({
      spawn: async () => ptys.shift() as FakePty,
      killProcess: processes.killProcess
    });
    const zombieIdentity = { ...identity, cliSessionId: "cli_session:zombie", paneId: "pane:zombie" };
    const exitedIdentity = { ...identity, cliSessionId: "cli_session:exited", paneId: "pane:exited" };
    await registry.attach({ identity: zombieIdentity, spawn: spawnSpec, afterSequence: -1 });
    await registry.attach({ identity: exitedIdentity, spawn: spawnSpec, afterSequence: -1 });
    await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });
    exitedPty.kill();

    const nowMs = Date.now();
    expect(registry.sessionCount()).toBe(3);
    expect(registry.inspect(exitedIdentity)?.status).toBe("EXITED");
    const recent = registry.sweepStaleSessions(nowMs + 10 * 60_000);
    expect(recent).toEqual({ reconciled: 1, pruned: 0 });
    expect(registry.inspect(zombieIdentity)?.status).toBe("EXITED");
    expect(registry.sessionCount()).toBe(3);
    expect(registry.inspect(exitedIdentity)).not.toBeNull();

    const later = registry.sweepStaleSessions(nowMs + 2 * 60 * 60_000);
    expect(later).toEqual({ reconciled: 0, pruned: 2 });
    expect(registry.sessionCount()).toBe(1);
    expect(registry.inspect(exitedIdentity)).toBeNull();
    expect(registry.inspect(zombieIdentity)).toBeNull();
    expect(registry.inspect(identity)?.status).toBe("RUNNING");
    expect(livePty.killed).toBe(false);
  });

  it("inactive sweep reconciles dead running sessions instead of waiting for the lease", async () => {
    vi.stubEnv("SPACE_CLI_HOST_INACTIVE_SESSION_MS", "7200000");
    const processes = new FakeProcesses();
    const zombiePty = new FakePty();
    const livePty = new FakePty(processes);
    const ptys = [zombiePty, livePty];
    const registry = new CliHostSessionRegistry({
      spawn: async () => ptys.shift() as FakePty,
      killProcess: processes.killProcess
    });
    const zombieIdentity = { ...identity, cliSessionId: "cli_session:zombie", paneId: "pane:zombie" };
    await registry.attach({ identity: zombieIdentity, spawn: spawnSpec, afterSequence: -1 });
    await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });

    const reaped = registry.reapInactiveSessions(2_000, 7_200_000);

    expect(reaped).toEqual([zombieIdentity.cliSessionId]);
    expect(zombiePty.killed).toBe(false);
    expect(registry.inspect(zombieIdentity)?.status).toBe("EXITED");
    expect(livePty.killed).toBe(false);
  });

  it("masks wrapped upload paths in PTY output without changing the terminal layout", async () => {
    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({ spawn: async () => pty });
    const outputEvents: Array<{ stream: string; data: string }> = [];
    const attached = await registry.attach(
      { identity, spawn: spawnSpec, afterSequence: -1 },
      (event) => {
        if (event.type === "output") outputEvents.push({ stream: event.stream, data: event.data });
      }
    );

    await registry.input(
      identity,
      attached.attachmentId,
      " /opt/spaceapp/var/artifacts/cli-uploads/room_1/pane_1/session_1/2026-09-13/upload_abc.png ",
      "hidden"
    );

    const firstSegment = "/opt/spaceapp/var/artifacts/cli-uploads/room_1/pane_1/";
    const secondSegment = "session_1/2026-09-13/upload_abc.png";
    pty.emitData(`> [Image #1] test\r\n${firstSegment}\r\n${secondSegment}\r\nagent turn started`);

    expect(outputEvents.map((e) => e.data).join("")).toBe(
      `> [Image #1] test\r\n${"[upload: upload_abc.png]".padEnd(firstSegment.length, " ")}\r\n` +
      `${" ".repeat(secondSegment.length)}\r\nagent turn started`
    );
  });

  // 23/12, SpaceApp Native on macOS: "2;1H" and "penCode includes free models" after a restart.
  it("keeps the CLI's output whole when a read ends inside a sequence after hidden terminal replies", async () => {
    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({ spawn: async () => pty });
    let output = "";
    const attached = await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 }, (event) => {
      if (event.type === "output") output += event.data;
    });
    for (const reply of ["\u001b[3;1R", "\u001b[O"]) await registry.input(identity, attached.attachmentId, reply, "hidden");

    const reads = ["draw\u001b[3", "2;1H", "\u001b[", "39mOpenCode includes free models"];
    for (const read of reads) pty.emitData(read);

    expect(output).toBe(reads.join(""));
  });

  it("never drops TUI frames that reference an upload directory", async () => {
    vi.useFakeTimers();
    try {
      const pty = new FakePty();
      const registry = new CliHostSessionRegistry({ spawn: async () => pty });
      const outputEvents: string[] = [];
      await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 }, (event) => {
        if (event.type === "output") outputEvents.push(event.data);
      });

      // Claude Code's differential renderer: relative cursor moves around a
      // tool line whose upload directory path has no file extension.
      const frame =
        "\u001b[10A\u001b[38;2;153;153;153m● Bash(ls -la /opt/spaceapp/var/artifacts/cli-uploads/room_x/pane_y/)\u001b[39m\u001b[K\r" +
        "\u001b[1B  ⎿  total 123648\u001b[K\r\u001b[2B\u001b[38;2;255;255;255m●\u001b[3G\u001b[39mDONE\u001b[K\r\u001b[3B❯ \r";
      pty.emitData(frame);
      vi.advanceTimersByTime(5_000);

      expect(outputEvents.join("")).toBe(frame);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds an upload path split across PTY chunks only briefly and then flushes it masked", async () => {
    vi.useFakeTimers();
    try {
      const pty = new FakePty();
      const registry = new CliHostSessionRegistry({ spawn: async () => pty });
      const outputEvents: string[] = [];
      await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 }, (event) => {
        if (event.type === "output") outputEvents.push(event.data);
      });

      const path = "/opt/spaceapp/var/artifacts/cli-uploads/room_1/upload_abcdefghijkl-photo.png";
      pty.emitData(`prompt ${path.slice(0, 50)}`);
      expect(outputEvents.join("")).toBe("prompt ");
      pty.emitData(`${path.slice(50)} and more`);
      const joined = `prompt ${"[upload: photo.png]".padEnd(path.length, " ")} and more`;
      expect(outputEvents.join("")).toBe(joined);

      const tailPath = "/opt/spaceapp/var/artifacts/cli-uploads/room_1/upload_x.png";
      pty.emitData(`tail ${tailPath}`);
      expect(outputEvents.join("")).toBe(`${joined}tail `);
      vi.advanceTimersByTime(CLI_UPLOAD_PATH_HOLD_MS);
      expect(outputEvents.join("")).toBe(`${joined}tail ${"[upload: upload_x.png]".padEnd(tailPath.length, " ")}`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("flushes a held upload path tail before reporting process exit", async () => {
    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({ spawn: async () => pty });
    const events: string[] = [];
    await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 }, (event) => {
      events.push(event.type === "output" ? event.data : `status:${event.status}`);
    });

    pty.emitData("last /cli-uploads/room/");
    pty.kill();

    expect(events).toEqual(["last ", "/cli-uploads/room/", "status:EXITED"]);
  });

  it("bounds attachment filtering for long whitespace and incomplete wrapped paths", () => {
    const pending = [{ value: "/cli-uploads/photo.png", remaining: "/cli-uploads/photo.png", expiresAtMs: Date.now() + 60_000 }];
    const whitespace = " \t\r\n".repeat(5_000);
    expect(consumeHiddenEcho(pending, whitespace + "agent output")).toBe(whitespace + "agent output");
    const incomplete = "/cli-uploads/room/" + " \r\n \t".repeat(5_000) + "missing_extension";
    expect(maskUploadPaths(incomplete)).toBe(incomplete);
    expect(uploadPathHoldStart(incomplete)).toBe(-1);
  });

  it("masks upload paths through ANSI, quoted paths and padded wraps with identical cell widths", () => {
    const output = "before\r\n\u001b[32m'/opt/spaceapp/var/artifacts/cli-uploads/room/  \r\n  pane/\u001b[0mphoto.png' \r\nafter";
    const masked = maskUploadPaths(output);
    const firstRun = "'/opt/spaceapp/var/artifacts/cli-uploads/room/";
    expect(masked).toBe(
      `before\r\n\u001b[32m${" [upload: photo.png]".padEnd(firstRun.length, " ")}  \r\n  ` +
      `${" ".repeat("pane/".length)}\u001b[0m${" ".repeat("photo.png'".length)} \r\nafter`
    );
    // eslint-disable-next-line no-control-regex -- PTY output: ESC starts the CSI sequences counted here
    const controls = /\u001b\[[0-9;?]*[ -/]*[@-~]|\r|\n/g;
    expect(masked.replace(controls, "").length).toBe(output.replace(controls, "").length);
    expect(masked.match(controls)).toEqual(output.match(controls));
    expect(maskUploadPaths("before /cli-uploads/photo.png after")).toBe(
      `before ${"[upload: photo.png]".padEnd("/cli-uploads/photo.png".length, " ")} after`
    );
    expect(maskUploadPaths(maskUploadPaths(output))).toBe(masked);
    const first = "/opt/spaceapp/var/artifacts/cli-uploads/r/upload_abcdefghijkl-one.png";
    const second = "/opt/spaceapp/var/artifacts/cli-uploads/r/upload_mnopqrstuvwx-two.png";
    expect(maskUploadPaths(`${first}\r\n${second}\r\nnext`)).toBe(
      `${"[upload: one.png]".padEnd(first.length, " ")}\r\n${"[upload: two.png]".padEnd(second.length, " ")}\r\nnext`
    );
    expect("before /cli-uploads/photo.png after".replace(CLI_UPLOAD_WRAPPED_PATH_PATTERN, "")).toBe("beforeafter");
  });

  it("only holds output that ends inside an upload path", () => {
    expect(uploadPathHoldStart("plain output\r\n")).toBe(-1);
    expect(uploadPathHoldStart("see /opt/spaceapp/var/arti")).toBe(4);
    expect(uploadPathHoldStart("ls /cli-up")).toBe(3);
    expect(uploadPathHoldStart("see '/opt/spaceapp/var/artifacts/cli-uploads/room_1/\r\n  pane")).toBe(4);
    expect(uploadPathHoldStart("x /cli-uploads/room/photo.png\u001b[39m\r")).toBe(2);
    expect(uploadPathHoldStart("x /cli-uploads/room/) next")).toBe(-1);
    expect(uploadPathHoldStart("x /cli-uploads/room/) then /opt/spaceapp/var/ar")).toBe(27);
    expect(uploadPathHoldStart(`x /cli-uploads/${"a".repeat(2_000)}`)).toBe(-1);
  });

  it("bounds outputBuffer on PTY exit to release memory and respects terminalSessionRetentionMs", async () => {
    const pty = new FakePty();
    const registry = new CliHostSessionRegistry({
      spawn: async () => pty,
      terminalSessionRetentionMs: 180_000 // 3 minutes
    });
    await registry.attach({ identity, spawn: spawnSpec, afterSequence: -1 });

    // Emit 100 output chunks
    for (let i = 0; i < 100; i++) {
      pty.emitData(`chunk-${i}\n`);
    }

    // While running, all 100 chunks are kept
    const inspectRunning = await registry.attach({ identity, afterSequence: 0 });
    expect(inspectRunning.replay.length).toBe(99);

    // Now exit the process
    pty.kill();
    expect(registry.inspect(identity)?.status).toBe("EXITED");

    // After exit, outputBuffer is trimmed to at most 50 chunks
    const managedExited = (registry as any).resolvedSessions.get(identity.cliSessionId);
    expect(managedExited.outputBuffer.length).toBeLessThanOrEqual(50);

    // Prunes after 3 minutes (180_000 ms)
    const nowMs = Date.now();
    expect(registry.sweepStaleSessions(nowMs + 60_000)).toEqual({ reconciled: 0, pruned: 0 });
    expect(registry.sweepStaleSessions(nowMs + 181_000)).toEqual({ reconciled: 0, pruned: 1 });
    expect(registry.inspect(identity)).toBeNull();
  });
});
