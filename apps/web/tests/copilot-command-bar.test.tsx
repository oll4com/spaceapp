import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopilotCommandBar, CopilotRunControls, type CopilotRunState } from "../src/features/copilot-kit/CopilotCommandBar.js";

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
