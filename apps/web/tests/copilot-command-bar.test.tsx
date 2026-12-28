import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopilotRail } from "../src/features/copilot-kit/CopilotRail.js";
import { Activity } from "../src/features/ui-theme/app-icons.js";
import { CopilotCommandBar, CopilotRunControls, CopilotStarters, OWN_STARTERS, type CopilotRunState } from "../src/features/copilot-kit/CopilotCommandBar.js";

afterEach(cleanup);

const labels = () => screen.getAllByRole("button").map((button) => button.textContent?.trim());

describe("CopilotRunControls (operator 19/12: one Start or Stop in every copilot)", () => {
  it.each<[CopilotRunState, boolean, string[]]>([
    ["IDLE", false, ["Start"]],
    ["STOPPED", false, ["Start"]],
    ["RUNNING", false, ["Stop"]],
    ["PAUSED", false, ["Resume"]],
    ["RUNNING", true, ["Stop"]],
    ["PAUSED", true, ["Start"]],
  ])("%s (noStop %s) shows icon + label buttons %j", (state, noStop, expected) => {
    render(<CopilotRunControls state={state} noStop={noStop} onRun={vi.fn()} />);
    expect(labels()).toEqual(expected);
    for (const button of screen.getAllByRole("button")) expect(button.querySelector("svg")).toBeTruthy();
  });

  it("Stop ends the run and sets Paused; Start clears Paused before it starts", async () => {
    const order: string[] = [];
    const paused = { checked: false, onChange: vi.fn(async (checked: boolean) => { order.push(`paused:${checked}`); }) };
    const onRun = vi.fn((action: string) => { order.push(action); });
    const view = render(<CopilotRunControls state="RUNNING" paused={paused} onRun={onRun} />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(order).toEqual(["stop", "paused:true"]);
    order.length = 0;
    // A paused pane reads stopped even while a run row says RUNNING: its agent takes nothing.
    view.rerender(<CopilotRunControls state="RUNNING" paused={{ ...paused, checked: true }} onRun={onRun} />);
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(order).toEqual(["paused:false", "start"]));
  });

  it("a copilot without a run loop sends pause for Stop", () => {
    const onRun = vi.fn();
    render(<CopilotRunControls state="RUNNING" noStop onRun={onRun} />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onRun).toHaveBeenCalledWith("pause");
  });

  it("the pill says who started the run, and drops it while Stopped", () => {
    const bar = (checked: boolean) => <CopilotCommandBar ariaLabel="bar" layout="split" agent={null} rail={{ open: false, collapseLabel: "c", expandLabel: "e", onToggle: vi.fn() }}
      status={{ tone: "running", label: "Running", started: { by: "SPACE_CONTROL", at: "2026-12-19T10:00:00.000Z" } }} run={{ state: "RUNNING", onRun: vi.fn() }} paused={{ checked, onChange: vi.fn() }} />;
    const view = render(bar(false));
    expect(screen.getByRole("status").textContent).toContain("by Space Control");
    view.rerender(bar(true));
    expect(screen.getByRole("status").textContent).not.toContain("by Space Control");
  });

  it("the pill says when an idle copilot starts next, never while it runs, is Stopped or the time has passed", () => {
    const bar = (state: CopilotRunState, checked: boolean, at: number) => <CopilotCommandBar ariaLabel="bar" layout="split" agent={null} rail={{ open: false, collapseLabel: "c", expandLabel: "e", onToggle: vi.fn() }}
      status={{ tone: "idle", label: "Idle", next: { reason: "FOLLOW_UP", at: new Date(at).toISOString() } }} run={{ state, onRun: vi.fn() }} paused={{ checked, onChange: vi.fn() }} />;
    const later = Date.now() + 3_600_000;
    const view = render(bar("IDLE", false, later));
    expect(screen.getByRole("status").textContent).toContain("next: follow-ups");
    for (const other of [bar("RUNNING", false, later), bar("IDLE", true, later), bar("IDLE", false, Date.now() - 1000)]) {
      view.rerender(other);
      expect(screen.getByRole("status").textContent).not.toContain("next:");
    }
  });

  it("Setup names who can start each copilot with the pill's labels", () => {
    const always = "It can be started: by you · by Space Control · by an agent · ";
    const own: Record<ComponentProps<typeof CopilotStarters>["copilot"], string> = { FREELANCE: "by the schedule", JOB: "by the schedule", MARKETING: "by the schedule",
      MAIL: "by new mail · by the schedule", MONITORING: "by a brief", SECURITY: "by a brief · by the schedule" };
    for (const [copilot, starters] of Object.entries(own)) {
      expect(render(<CopilotStarters copilot={copilot as keyof typeof own} />).container.textContent).toBe(always + starters);
    }
  });

  it("Setup's starters are the ones each copilot's API code starts runs with", () => {
    const folders: Record<keyof typeof OWN_STARTERS, string> = { FREELANCE: "freelance-copilot", JOB: "job-apply", MARKETING: "marketing-copilot", MAIL: "mail-copilot", MONITORING: "monitoring-copilot", SECURITY: "security-copilot" };
    for (const [copilot, folder] of Object.entries(folders)) {
      const root = join(__dirname, "../../api/src", folder);
      const code = readdirSync(root).filter((file) => file.endsWith(".ts")).map((file) => readFileSync(join(root, file), "utf8")).join("\n");
      const found = new Set([...code.matchAll(/(?:\b(?:startRun|autostart)\([^\n]*, |startedBy: (?:CopilotRunStarter = )?)"([A-Z_]+)"/g)].map((match) => match[1]!));
      // Every copilot's run route takes an agent; Security's watch pass starts its agent with no run event to read here.
      found.delete("AGENT");
      if (copilot === "SECURITY") found.add("SCHEDULE");
      expect([...found].sort(), copilot).toEqual([...OWN_STARTERS[copilot as keyof typeof OWN_STARTERS]].sort());
    }
  });

  it("shows the newest activity under the bar", () => {
    render(<CopilotCommandBar ariaLabel="bar" layout="split" agent={null} rail={{ open: false, collapseLabel: "c", expandLabel: "e", onToggle: vi.fn() }}
      status={{ tone: "running", label: "Running", now: { message: "Reads a new mail", createdAt: new Date().toISOString() } }} run={{ state: "RUNNING", onRun: vi.fn() }} />);
    expect(screen.getByTitle("Reads a new mail").textContent).toBe("just now Reads a new mail");
  });

  it("keeps the reference tabs behind More, except the open one", () => {
    const tabs = ["activity", "memory", "rules"].map((id) => ({ id, label: id, icon: Activity, available: true }));
    const names = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
    const rail = (active: string, list = tabs) => <CopilotRail tabs={list} active={active} collapsed={false} onSelect={vi.fn()}>{null}</CopilotRail>;
    const view = render(rail("activity"));
    expect(names()).toEqual(["activity"]);
    view.rerender(rail("rules"));
    expect(names()).toEqual(["activity", "rules"]);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(names()).toEqual(["activity", "memory", "rules"]);
    view.rerender(rail("activity", tabs.slice(0, 2)));
    expect(names()).toEqual(["activity", "memory"]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a phone strip keeps Setup and Fields behind More too, and folds again after a choice", () => {
    const tabs = ["queue", "fields", "setup"].map((id) => ({ id, label: id, icon: Activity, available: true }));
    const names = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
    const onSelect = vi.fn();
    render(<CopilotRail tabs={tabs} active="queue" collapsed={false} layout="stacked" onSelect={onSelect}>{null}</CopilotRail>);
    expect(names()).toEqual(["queue"]);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(names()).toEqual(["queue", "fields", "setup"]);
    fireEvent.click(screen.getByRole("tab", { name: "setup" }));
    expect(onSelect).toHaveBeenCalledWith("setup");
    expect(names()).toEqual(["queue"]);
  });

  it("no copilot pane renders its own command bar or run buttons", () => {
    const features = join(__dirname, "../src/features");
    const panes = ["app-studio-pane", "design-pane", "engineer-copilot-pane", "freelance-copilot-pane", "job-apply-pane", "mail-copilot-pane",
      "marketing-copilot-pane", "monitoring-copilot-pane", "security-copilot-pane", "video-pane"];
    for (const pane of panes) {
      for (const file of readdirSync(join(features, pane)).filter((name) => name.endsWith(".tsx"))) {
        const source = readFileSync(join(features, pane, file), "utf8");
        expect(source, `${pane}/${file}`).not.toMatch(/className="jc-bar"|className="jc-run-controls"|className="jc-run-pill/);
      }
    }
  });
});
