import { describe, expect, it, vi } from "vitest";
import type { Pane, PaneCliSession } from "@space/contracts";
import { createCopilotControl, startPaneCli, type CopilotInvoke } from "../src/nous/copilot-control.js";

const pane = (mode: string, extra: Partial<Pane> = {}): Pane =>
  ({ id: "pane:bob00001", roomId: "room:bruno001", paneName: "Bob", title: "Bob", mode, terminalRuntimeId: "cli:claude", isClosed: false, ...extra } as unknown as Pane);
const session = (extra: Partial<PaneCliSession> = {}): PaneCliSession =>
  ({ sessionId: "cli_session:s1", paneId: "pane:bob00001", runtimeId: "cli:claude", accountProfileId: "work", purpose: "NORMAL", isActive: true, status: "RUNNING", ...extra } as unknown as PaneCliSession);

function fixture(active: PaneCliSession | null, last: PaneCliSession | null = active, settings: Record<string, unknown> = { paused: false, autonomy: "ASSIST" }) {
  const invoke = vi.fn<CopilotInvoke>(async (_owner, method, url) =>
    method === "GET" && url.endsWith("/settings") ? { metadata: { view: { tab: "inbox" }, settings } }
      : url.includes("/run/") ? { status: url.endsWith("/start") ? "RUNNING" : url.endsWith("/pause") ? "PAUSED" : "STOPPED", kickoffSent: url.endsWith("/start") } : {});
  const control = createCopilotControl({ invoke, store: { getActivePaneCliSession: async () => active, listPaneCliSessions: async () => last ? [last] : [] } as never });
  return { invoke, control };
}

describe("space_copilot_control", () => {
  it("starts a copilot's stopped agent on the account its last session used, through the pane's own CLI route", async () => {
    const f = fixture(null, session({ isActive: false, status: "EXITED" }));
    expect(await f.control("user:operator", pane("MAIL_COPILOT"), "start_agent")).toBe("Started Bob's agent (cli:claude, account work).");
    expect(f.invoke).toHaveBeenCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/cli/session",
      { runtimeId: "cli:claude", includeTranscript: false, accountProfileId: "work" });
  });

  // 14/12 Emma: the Engineer lead came up on cli:gemini; start_agent moves it to Opus, or Astra while Claude has no room (operator 5/12).
  it("moves an Engineer lead on another CLI to Opus, or Astra while Claude has no room, then restarts it there", async () => {
    const lead = pane("ENGINEER_COPILOT", { terminalRuntimeId: "cli:gemini", modelId: "gemini-4-hydrogen" });
    const make = (rooms: unknown[]) => {
      const invoke = vi.fn<CopilotInvoke>(async () => ({}));
      const start = vi.fn(async () => ({}));
      const active = session({ runtimeId: "cli:gemini" });
      const control = createCopilotControl({ invoke, store: { getActivePaneCliSession: async () => active, listPaneCliSessions: async () => [active] } as never,
        start, hostRunning: async () => true, providerRooms: async () => rooms as never });
      return { invoke, start, control };
    };
    const opus = make([]);
    expect(await opus.control("user:operator", lead, "start_agent")).toContain("from cli:gemini to cli:claude (claude-opus-5-5");
    expect(opus.invoke.mock.calls.map((call) => [call[1], call[2], call[3]])).toEqual([
      ["PATCH", "/api/panes/pane%3Abob00001", { terminalRuntimeId: "cli:claude", modelId: "claude-opus-5-5" }],
      ["POST", "/api/panes/pane%3Abob00001/cli/session", { runtimeId: "cli:claude", includeTranscript: false, forceRestart: true }]]);
    expect(opus.start).toHaveBeenCalledWith(expect.objectContaining({ terminalRuntimeId: "cli:claude" }));
    const room = (key: string, nowLeft: number) => ({ key, name: key, provider: null, accounts: 2, nowLeft, atReset: null, pace: null, points: null });
    const astra = make([room("claude", 0), room("gemini", 80), room("codex", 50)]);
    expect(await astra.control("user:operator", lead, "start_agent")).toContain("to cli:codex (gpt-6-astra");
    const onClaude = make([]);
    expect(await onClaude.control("user:operator", pane("ENGINEER_COPILOT"), "start_agent")).toBe("Bob's agent is already running.");
  });

  it("starts the always-on Mail Copilot on Space Gateway whatever its last session used, unless the gateway or a pin says otherwise (Nous 03:20 BKK 1/11)", async () => {
    const withGateway = (gateway: string | null) => {
      const invoke = vi.fn<CopilotInvoke>(async () => ({}));
      const last = session({ accountProfileId: "api", isActive: false, status: "EXITED" });
      return { invoke, control: createCopilotControl({ invoke, store: { getActivePaneCliSession: async () => null, listPaneCliSessions: async () => [last] } as never, gatewayAccount: async () => gateway }) };
    };
    const ready = withGateway("space-gateway");
    expect(await ready.control("user:operator", pane("MAIL_COPILOT"), "start_agent")).toBe("Started Bob's agent (cli:claude, account space-gateway).");
    expect(ready.invoke).toHaveBeenCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/cli/session", { runtimeId: "cli:claude", includeTranscript: false, accountProfileId: "space-gateway" });
    // Other copilots keep their last account; a pinned direct account or a gateway that does not serve keeps the last one too.
    await ready.control("user:operator", pane("FREELANCE_COPILOT"), "start_agent");
    expect(ready.invoke).toHaveBeenLastCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/cli/session", { runtimeId: "cli:claude", includeTranscript: false, accountProfileId: "api" });
    const pinned = withGateway(null);
    await pinned.control("user:operator", pane("MAIL_COPILOT"), "start_agent");
    expect(pinned.invoke).toHaveBeenCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/cli/session", { runtimeId: "cli:claude", includeTranscript: false, accountProfileId: "api" });
  });

  it("leaves a running agent alone and starts a pane whose last session ran another CLI on the default account", async () => {
    const running = fixture(session());
    expect(await running.control("user:operator", pane("MAIL_COPILOT"), "start_agent")).toBe("Bob's agent is already running.");
    expect(running.invoke).not.toHaveBeenCalled();
    const switched = fixture(null, session({ runtimeId: "cli:codex", isActive: false, status: "EXITED" }));
    await switched.control("user:operator", pane("FREELANCE_COPILOT"), "start_agent");
    expect(switched.invoke).toHaveBeenCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/cli/session", { runtimeId: "cli:claude", includeTranscript: false });
  });

  it("starts the CLI itself and replaces a record with no process behind it (App Studio 23, 2026-10-23)", async () => {
    const withStart = (active: PaneCliSession | null, hostRunning: boolean) => {
      const invoke = vi.fn<CopilotInvoke>(async () => ({}));
      const start = vi.fn(async () => ({ sessionId: "cli_session:started" }));
      const store = { getActivePaneCliSession: async () => active, listPaneCliSessions: async () => active ? [active] : [] } as never;
      return { invoke, start, store, control: createCopilotControl({ invoke, store, start, hostRunning: async () => hostRunning }) };
    };
    // A record whose host process runs: nothing to do.
    const live = withStart(session(), true);
    expect(await live.control("user:operator", pane("APP_STUDIO"), "start_agent")).toBe("Bob's agent is already running.");
    expect(live.start).not.toHaveBeenCalled();
    // A record left by an allocation nobody started: started as it is, no second session.
    const stale = withStart(session(), false);
    expect(await stale.control("user:operator", pane("APP_STUDIO"), "start_agent")).toBe("Started Bob's agent (cli:claude).");
    expect(stale.start).toHaveBeenCalledWith(expect.objectContaining({ id: "pane:bob00001" }));
    expect(stale.invoke).not.toHaveBeenCalled();
    // No record: the session route opens it (persona, account), then the CLI starts.
    const none = withStart(null, false);
    await none.control("user:operator", pane("DESIGN"), "start_agent");
    expect(none.invoke).toHaveBeenCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/cli/session", { runtimeId: "cli:claude", includeTranscript: false });
    expect(none.start).toHaveBeenCalledTimes(1);
    // Space Control's start goes through the same function.
    expect(await startPaneCli({ invoke: live.invoke, store: live.store, start: live.start, hostRunning: async () => true }, "user:operator", pane("VIDEO")))
      .toEqual({ status: "COMPLETED", detail: "Pane session is already active." });
    expect(await startPaneCli({ invoke: stale.invoke, store: stale.store, start: stale.start, hostRunning: async () => false }, "user:operator", pane("VIDEO")))
      .toEqual({ sessionId: "cli_session:started" });
    // 4/12 06:56Z Dana: a restart (force) replaces a live CLI through the session route's forceRestart, then starts it.
    const forced = withStart(session(), true);
    expect(await startPaneCli({ invoke: forced.invoke, store: forced.store, start: forced.start, hostRunning: async () => true }, "user:operator", pane("VIDEO"), true))
      .toEqual({ sessionId: "cli_session:started" });
    expect(forced.invoke).toHaveBeenCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/cli/session", expect.objectContaining({ forceRestart: true }));
    // Nothing running: force starts it plainly, no forceRestart.
    const idle = withStart(null, false);
    await startPaneCli({ invoke: idle.invoke, store: idle.store, start: idle.start, hostRunning: async () => false }, "user:operator", pane("VIDEO"), true);
    expect(idle.invoke).toHaveBeenCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/cli/session", { runtimeId: "cli:claude", includeTranscript: false });
  });

  it("stops only a running agent", async () => {
    const running = fixture(session());
    expect(await running.control("user:operator", pane("JOB_APPLY"), "stop_agent")).toBe("Stopped Bob's agent.");
    expect(running.invoke).toHaveBeenCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/cli/interrupt", { reason: "Stopped by Nous." });
    const login = fixture(session({ purpose: "LOGIN" } as Partial<PaneCliSession>));
    expect(await login.control("user:operator", pane("JOB_APPLY"), "stop_agent")).toBe("Bob's agent is not running.");
    expect(login.invoke).not.toHaveBeenCalled();
  });

  it("pauses and resumes through the copilot's settings, keeping the rest of them", async () => {
    const f = fixture(null);
    expect(await f.control("user:operator", pane("MARKETING_COPILOT"), "pause")).toBe("Paused Bob.");
    expect(f.invoke).toHaveBeenLastCalledWith("user:operator", "PUT", "/api/panes/pane%3Abob00001/marketing-copilot/settings",
      { view: { tab: "inbox" }, settings: { paused: true, autonomy: "ASSIST" } });
    expect(await f.control("user:operator", pane("MARKETING_COPILOT"), "resume")).toBe("Bob is already on.");
    const paused = fixture(null, null, { paused: true });
    expect(await paused.control("user:operator", pane("JOB_APPLY"), "resume")).toBe("Resumed Bob.");
    expect(paused.invoke).toHaveBeenLastCalledWith("user:operator", "PUT", "/api/panes/pane%3Abob00001/job-apply/settings", { view: { tab: "inbox" }, settings: { paused: false } });
  });

  it("starts, pauses and stops the run on each copilot's run route", async () => {
    const f = fixture(session());
    expect(await f.control("user:operator", pane("MAIL_COPILOT"), "run_start")).toBe("Bob's run is RUNNING; its agent got the kickoff.");
    expect(f.invoke).toHaveBeenLastCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/mail-copilot/run/start", {});
    expect(await f.control("user:operator", pane("FREELANCE_COPILOT"), "run_pause")).toBe("Bob's run is PAUSED.");
    expect(f.invoke).toHaveBeenLastCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/freelance-copilot/run/pause", {});
    expect(await f.control("user:operator", pane("JOB_APPLY"), "run_stop")).toBe("Stopped Bob's run.");
    expect(f.invoke).toHaveBeenLastCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/job-apply/run/stop", {});
  });

  it("controls an App Studio pane through its own settings and run routes", async () => {
    const f = fixture(session(), session(), { paused: false, devices: ["iphone-402x874"] });
    expect(await f.control("user:operator", pane("APP_STUDIO"), "pause")).toBe("Paused Bob.");
    expect(f.invoke).toHaveBeenLastCalledWith("user:operator", "PUT", "/api/panes/pane%3Abob00001/app-studio/settings",
      { view: { tab: "inbox" }, settings: { paused: true, devices: ["iphone-402x874"] } });
    expect(await f.control("user:operator", pane("APP_STUDIO"), "run_start")).toBe("Bob's run is RUNNING; its agent got the kickoff.");
    expect(f.invoke).toHaveBeenLastCalledWith("user:operator", "POST", "/api/panes/pane%3Abob00001/app-studio/run/start", {});
    // Nous 19/12 (Bob): a Start with no kickoff says why.
    f.invoke.mockResolvedValueOnce({ status: "RUNNING", kickoffSent: false, kickoffSkipped: "BUSY" });
    expect(await f.control("user:operator", pane("APP_STUDIO"), "run_start")).toBe("Bob's run is RUNNING; no kickoff was typed: its CLI is not at an empty prompt (still working, or no CLI is running).");
  });

  it("pauses and resumes the Engineer lead through its state and settings routes and refuses runs (plan Gi_zzOto4H1X S7)", async () => {
    const settings = { paused: false, parallelLimit: 10, autoTriageSmall: true };
    const invoke = vi.fn<CopilotInvoke>(async (_owner, method, url) => method === "GET" && url.endsWith("/engineer-copilot/state") ? { metadata: { version: 1, role: "LEAD", projectId: null, settings }, projects: [], events: [] } : {});
    const control = createCopilotControl({ invoke, store: { getActivePaneCliSession: async () => session(), listPaneCliSessions: async () => [] } as never });
    expect(await control("user:operator", pane("ENGINEER_COPILOT"), "pause")).toBe("Paused Bob.");
    expect(invoke).toHaveBeenLastCalledWith("user:operator", "PUT", "/api/panes/pane%3Abob00001/engineer-copilot/settings", { paused: true, parallelLimit: 10, autoTriageSmall: true });
    expect(await control("user:operator", pane("ENGINEER_COPILOT"), "resume")).toBe("Bob is already on.");
    await expect(control("user:operator", pane("ENGINEER_COPILOT"), "run_start")).rejects.toThrow("space_copilot_brief");
  });

  it("refuses panes that are not copilots", async () => {
    const f = fixture(session());
    await expect(f.control("user:operator", pane("TERMINAL"), "start_agent")).rejects.toThrow("not a copilot pane");
    expect(f.invoke).not.toHaveBeenCalled();
  });

  it("names the pane, the action and the next step when a copilot route answers a bare 500 (Daily Nous errors 13/11 19:10, Bob run_start in Dino)", async () => {
    const failing = (message: string, internal = true) => createCopilotControl({ invoke: async () => { throw Object.assign(new Error(message), { internal }); },
      store: { getActivePaneCliSession: async () => session(), listPaneCliSessions: async () => [] } as never });
    await expect(failing("The request could not be completed.")("user:operator", pane("JOB_APPLY"), "run_start"))
      .rejects.toThrow(/^Bob \(JOB_APPLY\): run_start hit an internal error in Space.*space_copilot_state.*start_agent first.*try run_start once more/);
    // 14/11: controlInvoke's NOT CONFIRMED answer keeps its op and cause in the same text.
    await expect(failing("NOT CONFIRMED POST /api/panes/pane%3Ab/cli/session: TypeError: x is undefined (request req_1). It may have run in part: read the pane before repeating it.")("user:operator", pane("JOB_APPLY"), "run_start"))
      .rejects.toThrow("Bob (JOB_APPLY): run_start hit an internal error in Space, not in the pane (NOT CONFIRMED POST /api/panes/pane%3Ab/cli/session: TypeError: x is undefined (request req_1). It may have run in part: read the pane before repeating it.) Read the copilot");
    // A route's own answer already says why: it passes unchanged (Nous's ready and control-lease gates read it).
    await expect(failing("The CLI has not opened its input yet.", false)("user:operator", pane("JOB_APPLY"), "run_start")).rejects.toThrow(/^The CLI has not opened/);
  });
});
