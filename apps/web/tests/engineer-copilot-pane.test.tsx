// Engineer Copilot lead pane (plan clipboard:Gi_zzOto4H1X S6): the board groups projects by status, Release names a held project's
// areas before it goes to a worker, Cancel and answers reach the S3 routes, Setup saves any parallel limit (no cap), English by default.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRuntime, EngineerEvent, EngineerProject, Pane } from "@space/contracts";
import { defaultEngineerCopilotPaneMetadata } from "@space/contracts";
import { EngineerCopilotPane, tabsForLayout } from "../src/features/engineer-copilot-pane/EngineerCopilotPane.js";
import { EngineerCopilotSwitchCard } from "../src/features/engineer-copilot-pane/EngineerCopilotSwitchCard.js";
import { ENGINEER_COPILOT_KIND, copilotKindForMode } from "../src/features/copilot-kit/copilot-kind.js";

const apiMock = vi.hoisted(() => ({
  engineerCopilotState: vi.fn(), updateEngineerCopilotSettings: vi.fn(), setEngineerProjectStatus: vi.fn(), answerEngineerQuestion: vi.fn(),
  engineerCopilotMemory: vi.fn(), deleteEngineerCopilotMemory: vi.fn(),
  userSettings: vi.fn(), updateUserSettings: vi.fn(), cliRuntimes: vi.fn(), cliRuntimesSnapshot: vi.fn(), listCliAccountProfiles: vi.fn(), activeCliSession: vi.fn()
}));
vi.mock("../src/api.js", () => ({ api: apiMock }));
vi.mock("../src/runtime/SpaceRuntime.js", () => ({ getSpaceRuntime: () => ({ platform: { localStorage: window.localStorage } }) }));

const at = "2026-12-05T08:00:00.000Z";
const registry = { data: [{ id: "cli:claude", displayName: "Claude Code CLI", status: "ENABLED", statusReason: "Ready", authState: "READY", capabilities: ["CLI"] } as unknown as AgentRuntime], checkedAt: at };
const pane = { id: "pane:engineer01", roomId: "room:engineer01", title: "Engineer Copilot", titleSource: "auto", mode: "ENGINEER_COPILOT", status: "IDLE",
  providerId: null, modelId: null, reasoningEffort: "high", cwd: null, order: 0, columnSpan: 1, isMaximized: false, isMinimized: false, isClosed: false,
  split: { parentId: null, direction: null, size: null }, categoryColor: null, vncTarget: null, terminalRuntimeId: "cli:claude", createdAt: at, updatedAt: at } as unknown as Pane;
const project = (id: string, title: string, status: EngineerProject["status"], extra: Partial<EngineerProject> = {}): EngineerProject => ({
  id, ownerUserId: "user:operator", kind: "FIX", title, brief: "b", source: "NOUS", sourceRef: null, dedupeKey: id, priority: 2, status, planId: null, areas: [],
  paneId: null, worktree: null, branch: null, tickets: [], model: null, leaseUntil: null, attempts: 0, blockedReason: null, createdAt: at, updatedAt: at, finishedAt: null, ...extra });
const event = (id: string, type: EngineerEvent["type"], message: string, payload: Record<string, unknown> = {}): EngineerEvent =>
  ({ id, ownerUserId: "user:operator", projectId: "engproj:running01", paneId: null, type, message, payload, createdAt: at });

describe("EngineerCopilotPane", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    apiMock.engineerCopilotState.mockResolvedValue({
      metadata: defaultEngineerCopilotPaneMetadata(),
      projects: [
        project("engproj:held0001", "Room switch tweak", "NEEDS_DECISION", { areas: ["apps/web/src/App.tsx"], blockedReason: "User-Protected Code: Warm" }),
        project("engproj:running01", "Queue verify bound", "RUNNING", { paneId: "pane:worker001", tickets: ["q-20261205-100000-aaaa"] }),
        project("engproj:queued01", "Tidy Setup labels", "QUEUED"),
        project("engproj:done0001", "Old fix", "DONE")
      ],
      events: [event("engevt:question1", "QUESTION", "Keep the 3 minute bound?"), event("engevt:asked0002", "QUESTION", "Answered one"), event("engevt:answer002", "ANSWER", "Yes", { questionId: "engevt:asked0002" }),
        { ...event("engevt:stale0001", "QUESTION", "Asked by a finished project"), projectId: "engproj:done0001" },
        event("engevt:review001", "NOTE", "Panel HOLD", { kind: "REVIEW", commit: "c".repeat(40), outcome: "HOLD", reviews: [
          { family: "CLAUDE", model: "claude/claude-opus-5-5", verdict: { win: "HIGH", shippingRisk: "MEDIUM", complexityWorthIt: true, findings: ["x"] }, failure: null },
          { family: "GEMINI", model: "antigravity/gemini-4-neon", verdict: null, failure: "quota" }] })]
    });
    apiMock.setEngineerProjectStatus.mockResolvedValue({});
    apiMock.answerEngineerQuestion.mockResolvedValue({});
    apiMock.engineerCopilotMemory.mockResolvedValue({ memories: [] });
    apiMock.updateEngineerCopilotSettings.mockImplementation(async (_paneId: string, settings: unknown) => ({ metadata: { ...defaultEngineerCopilotPaneMetadata(), settings } }));
    apiMock.userSettings.mockResolvedValue({ engineerCopilot: null });
    apiMock.cliRuntimes.mockResolvedValue(registry);
    apiMock.cliRuntimesSnapshot.mockReturnValue(registry);
    apiMock.listCliAccountProfiles.mockResolvedValue({ runtimeId: "cli:claude", profiles: [], gatewayProfile: null, defaultProfileId: null });
    apiMock.activeCliSession.mockResolvedValue({ session: { runtimeId: "cli:claude", accountProfileId: null } });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("turns the copilot off from Settings, puts the switch back when the save fails, and says so in the pane", async () => {
    render(<EngineerCopilotSwitchCard />);
    const toggle = await screen.findByRole<HTMLInputElement>("switch", { name: "Use Engineer Copilot" });
    await waitFor(() => expect(toggle.disabled).toBe(false));
    expect(toggle.checked).toBe(true);
    apiMock.updateUserSettings.mockResolvedValueOnce({});
    fireEvent.click(toggle);
    await waitFor(() => expect(apiMock.updateUserSettings).toHaveBeenCalledWith({ engineerCopilotEnabled: false }));
    expect(toggle.checked).toBe(false);
    apiMock.updateUserSettings.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(toggle);
    await screen.findByText("offline");
    expect(toggle.checked).toBe(false);
    cleanup();
    apiMock.engineerCopilotState.mockResolvedValue({ metadata: defaultEngineerCopilotPaneMetadata(), enabled: false, projects: [], events: [] });
    render(<EngineerCopilotPane pane={pane} isVisible terminal={<div />} />);
    await screen.findByText("Switched off");
    screen.getByText(/Off in Settings/);
  });

  it("is a copilot kind on Claude Code with the projects board as its main surface", () => {
    expect(copilotKindForMode("ENGINEER_COPILOT")).toBe(ENGINEER_COPILOT_KIND);
    expect(ENGINEER_COPILOT_KIND).toMatchObject({ label: "Engineer Copilot", preferredRuntimeId: "cli:claude", settingsKey: "engineerCopilot", controlPrefix: "engineer-copilot" });
    expect(tabsForLayout("split")).toEqual(["activity", "memory", "setup", "terminal"]);
    expect(tabsForLayout("stacked")[0]).toBe("projects");
  });

  it("groups the board by status, releases a held project only after naming its areas, and cancels", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<EngineerCopilotPane pane={pane} isVisible terminal={<div />} />);
    const needs = await screen.findByRole("region", { name: "Needs you" });
    expect(within(needs).getByText("Room switch tweak")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Running" })).getByText(/worker pane:worker001/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Running" })).getByText(/Review panel HOLD on cccccccccccc: claude\/claude-opus-5-5 win HIGH, risk MEDIUM · antigravity\/gemini-4-neon missing/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Backlog" })).getByText("Tidy Setup labels")).toBeTruthy();
    expect(screen.getByText("1 running · 1 waiting")).toBeTruthy();
    expect(screen.getByText("2 need you")).toBeTruthy();

    fireEvent.click(within(needs).getByRole("button", { name: "Release" }));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("apps/web/src/App.tsx"));
    expect(apiMock.setEngineerProjectStatus).not.toHaveBeenCalled();
    fireEvent.click(within(needs).getByRole("button", { name: "Release" }));
    await waitFor(() => expect(apiMock.setEngineerProjectStatus).toHaveBeenCalledWith(pane.id, "engproj:held0001", "READY", expect.any(String)));
    fireEvent.click(within(screen.getByRole("region", { name: "Backlog" })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(apiMock.setEngineerProjectStatus).toHaveBeenCalledWith(pane.id, "engproj:queued01", "CANCELLED", expect.any(String)));
    expect(within(screen.getByRole("region", { name: "Landed" })).getByText("Old fix")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Landed" })).queryByRole("button")).toBeNull();
  });

  it("23/12: shows each running project's CLI as a tab, mounts only the chosen one, and a card's Go opens its tab", async () => {
    const base = await apiMock.engineerCopilotState();
    const tab = { ...pane, id: "pane:worker001", mode: "TERMINAL", title: "Engineer: Queue verify bound", engineerCopilotMetadata: { ...defaultEngineerCopilotPaneMetadata(), role: "WORKER", projectId: "engproj:running01" } } as unknown as Pane;
    apiMock.engineerCopilotState.mockResolvedValue({ ...base, tabs: [tab, { ...tab, id: "pane:worker002", title: "Engineer: Other" }] });
    const renderTab = vi.fn((shown: Pane) => <div data-testid="cli">{shown.id}</div>);
    render(<EngineerCopilotPane pane={pane} isVisible terminal={<div />} renderTab={renderTab} />);
    const strip = await screen.findByRole("tablist", { name: "CLI tabs" });
    expect(screen.queryByTestId("cli")).toBeNull();
    fireEvent.click(within(strip).getAllByRole("tab", { name: "Queue verify bound" })[0]!);
    expect(screen.getAllByTestId("cli").map((item) => item.textContent)).toEqual(["pane:worker001"]);
    expect(screen.queryByRole("region", { name: "Backlog" })).toBeNull();
    fireEvent.click(within(strip).getByRole("tab", { name: "Board" }));
    fireEvent.click(within(screen.getByRole("region", { name: "Running" })).getByRole("button", { name: "Open CLI" }));
    expect(screen.getByTestId("cli")).toBeTruthy();
    window.dispatchEvent(new CustomEvent("space:notification-open", { detail: { paneId: pane.id, target: "cli:pane:worker002" } }));
    await waitFor(() => expect(screen.getByTestId("cli").textContent).toBe("pane:worker002"));
  });

  it("\"N need you\" lists every counted item by kind and opens where each is answered", async () => {
    render(<EngineerCopilotPane pane={pane} isVisible terminal={<div />} />);
    fireEvent.click(await screen.findByRole("button", { name: "2 need you" }));
    const list = screen.getByRole("list", { name: "Waiting for you" });
    const items = within(list).getAllByRole("button");
    expect(items.map((item) => item.textContent)).toEqual(["Decision Room switch tweak", "Question Keep the 3 minute bound?"]);
    fireEvent.click(items[0]!);
    await waitFor(() => expect(document.activeElement?.getAttribute("data-project-id")).toBe("engproj:held0001"));
    expect(screen.queryByRole("list", { name: "Waiting for you" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "2 need you" }));
    fireEvent.click(within(screen.getByRole("list", { name: "Waiting for you" })).getAllByRole("button")[1]!);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Your answer" })));
  });

  it("answers only an open worker question and saves a parallel limit above 10", async () => {
    render(<EngineerCopilotPane pane={pane} isVisible terminal={<div />} />);
    expect(await screen.findAllByText("Keep the 3 minute bound?", { ignore: ".jc-bar-now" })).toHaveLength(2);
    expect(screen.getAllByRole("textbox", { name: "Your answer" })).toHaveLength(1);
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), { target: { value: "Keep it." } });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    await waitFor(() => expect(apiMock.answerEngineerQuestion).toHaveBeenCalledWith(pane.id, "engevt:question1", "Keep it."));

    fireEvent.click(screen.getByRole("tab", { name: /Setup/ }));
    fireEvent.change(await screen.findByLabelText(/^Parallel projects/), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(apiMock.updateEngineerCopilotSettings).toHaveBeenCalledWith(pane.id, { paused: false, parallelLimit: 40 }));
  });

  it("Stop and Start flip Paused, the need-you list's question opens Activity, and a question names its project", async () => {
    render(<EngineerCopilotPane pane={pane} isVisible terminal={<div />} />);
    fireEvent.click(await screen.findByRole("tab", { name: /Setup/ }));
    fireEvent.click(screen.getByRole("button", { name: "2 need you" }));
    fireEvent.click(within(screen.getByRole("list", { name: "Waiting for you" })).getByRole("button", { name: /^Question/ }));
    expect(await screen.findByText("A worker asks, for Queue verify bound")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(apiMock.updateEngineerCopilotSettings).toHaveBeenLastCalledWith(pane.id, expect.objectContaining({ paused: true })));
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    await waitFor(() => expect(apiMock.updateEngineerCopilotSettings).toHaveBeenLastCalledWith(pane.id, expect.objectContaining({ paused: false })));
  });
});
