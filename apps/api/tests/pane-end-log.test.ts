import { describe, expect, it, vi } from "vitest";
import { appDiagnosticsTechnicalEventSchema, hibernatedReason, type PaneCliSession } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import { classifyPaneEnd, HOST_EXIT_TRACE, logPaneEnds, notePaneEndIntent } from "../src/pane-end-log.js";

const running = (paneId: string): PaneCliSession => ({
  sessionId: `cli_session:${paneId}`, paneId, roomId: "room:test01", runtimeId: "cli:claude", providerId: "anthropic", agentId: null,
  modelId: "claude-opus-5-5", reasoningEffort: null, cwd: "/tmp", purpose: "NORMAL", launchMode: "RESUME", accountProfileId: "main",
  status: "RUNNING", statusReason: null, exitCode: null, isActive: true, startedAt: new Date(Date.now() - 90_000).toISOString(),
  updatedAt: new Date().toISOString(), endedAt: null
} as unknown as PaneCliSession);

function harness(tail = "") {
  const sessions = new Map<string, PaneCliSession>();
  const audits: Array<{ action: string; traceId: string; metadata: Record<string, unknown> }> = [];
  const captured: unknown[] = [];
  const store = {
    getPaneCliSession: (id: string) => Promise.resolve(sessions.get(id) ?? null),
    updatePaneCliSession: (id: string, patch: Partial<PaneCliSession>) => {
      const next = { ...sessions.get(id)!, ...patch } as PaneCliSession;
      sessions.set(id, next);
      return Promise.resolve(next);
    },
    recordAuditEvent: (input: (typeof audits)[number]) => { audits.push(input); return Promise.resolve(input); },
    listPaneCliTranscriptChunks: () => Promise.resolve([{ content: tail }]),
    getPane: (paneId: string) => Promise.resolve({ id: paneId, paneName: "Andy" })
  } as unknown as SpaceStore;
  logPaneEnds(store, { capture: async (event) => { captured.push(event); }, warn: (error) => { throw error; } });
  const end = async (paneId: string, patch: Partial<PaneCliSession>, traceId?: string) => {
    if (!sessions.has(`cli_session:${paneId}`)) sessions.set(`cli_session:${paneId}`, running(paneId));
    const count = audits.length;
    await store.updatePaneCliSession(`cli_session:${paneId}`, patch as never, traceId);
    await vi.waitFor(() => expect(audits.length).toBeGreaterThan(count));
    return audits.at(-1)!.metadata;
  };
  return { store, audits, captured, end };
}

describe("pane end log (operator 5/12: record every pane close with its cause)", () => {
  it("logs a CLI that exits by itself with a non-zero code as PROCESS_EXIT with its code and screen tail", async () => {
    const { end, captured } = harness("\u001b[31mAPI Error: 429 Too Many Requests\u001b[0m token=abc123secret");
    const record = await end("pane:self01", { status: "ERROR", statusReason: "CLI process exited with code 1.", exitCode: 1, isActive: false }, HOST_EXIT_TRACE);
    expect(record).toMatchObject({ kind: "SESSION_EXIT", actor: "PROCESS_EXIT", unexpected: true, exitCode: 1, providerError: "RATE_LIMIT", paneName: "Andy", runtimeId: "cli:claude" });
    expect(record.screenTail).toContain("429 Too Many Requests");
    expect(record.screenTail).not.toContain("abc123secret");
    expect(record.uptimeS).toBeGreaterThanOrEqual(89);
    await vi.waitFor(() => expect(captured).toHaveLength(1));
    // The debug capture event passes the same contract a page's events do.
    expect(appDiagnosticsTechnicalEventSchema.safeParse({ sequence: 1, occurredAt: new Date().toISOString(), category: "PANE", ...captured[0] as object }).success).toBe(true);
  });

  it("names the stopper: sleep sweep, Nous through Space Control, standing orders, a plain stop request, an account switch", async () => {
    const { end } = harness();
    expect(await end("pane:sleep1", { status: "EXITED", statusReason: hibernatedReason("2026-12-05T10:00:00.000Z") }, HOST_EXIT_TRACE))
      .toMatchObject({ kind: "HIBERNATE", actor: "HIBERNATE_SWEEP", unexpected: false });

    // app.ts closePane notes Nous first; the DELETE route then only fills gaps, and the terminate adds nothing over them.
    notePaneEndIntent("pane:nous01", { kind: "CLOSE", actor: "NOUS_TOOL", traceId: "nous:nous_turn:abc" });
    notePaneEndIntent("pane:nous01", { kind: "CLOSE", actor: "SPACE_CONTROL", traceId: "req:route0001" });
    notePaneEndIntent("pane:nous01", { traceId: "req:route0001" });
    expect(await end("pane:nous01", { status: "EXITED", statusReason: "Pane closed.", exitCode: null }, HOST_EXIT_TRACE))
      .toMatchObject({ kind: "CLOSE", actor: "NOUS_TOOL", cause: "Pane closed.", unexpected: false });

    notePaneEndIntent("pane:stand1", { kind: "CLOSE", traceId: "nous:standing-close:1:pane:stand1" });
    expect(await end("pane:stand1", { status: "EXITED", statusReason: "Pane closed." }, HOST_EXIT_TRACE)).toMatchObject({ actor: "STANDING_ORDERS" });

    notePaneEndIntent("pane:stop01", { traceId: "req:whatever1" });
    expect(await end("pane:stop01", { status: "EXITED", statusReason: "CLI process exited by signal 9." }, HOST_EXIT_TRACE))
      .toMatchObject({ actor: "SPACE", signal: "9", unexpected: false });

    notePaneEndIntent("pane:acct01", { kind: "ACCOUNT_SWITCH", actor: "ACCOUNT_SWITCH", traceId: "req:switch001" });
    expect(await end("pane:acct01", { status: "EXITED", statusReason: "Account profile switched" }, "req:switch001"))
      .toMatchObject({ kind: "ACCOUNT_SWITCH", actor: "ACCOUNT_SWITCH" });
  });

  it("logs a session's end once: the second EXITED write (the stopper's own after the host exit) adds no row", async () => {
    const { store, audits, end } = harness();
    await end("pane:once01", { status: "EXITED", statusReason: "CLI process exited by signal 9." }, HOST_EXIT_TRACE);
    await store.updatePaneCliSession("cli_session:pane:once01", { status: "EXITED", statusReason: "Account profile switched" } as never, "req:x0000001");
    await store.updatePaneCliSession("cli_session:pane:once01", { status: "RUNNING" } as never, "req:x0000001");
    expect(audits).toHaveLength(1);
  });

  it("an intent older than two minutes no longer names the actor", async () => {
    const { end } = harness();
    notePaneEndIntent("pane:old001", { actor: "OPERATOR_UI" }, Date.now() - 180_000);
    expect(await end("pane:old001", { status: "EXITED", statusReason: "CLI process exited with code 0.", exitCode: 0 }, HOST_EXIT_TRACE))
      .toMatchObject({ actor: "PROCESS_EXIT", exitCode: 0 });
    expect(classifyPaneEnd({ statusReason: "x", traceId: "req:abc00001", intent: { traceId: "task_reopen:abc" } }).actor).toBe("TASK_SCHEDULER");
  });
});
