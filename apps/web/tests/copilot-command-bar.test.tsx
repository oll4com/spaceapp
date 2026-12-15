import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopilotRunControls, type CopilotRunState } from "../src/features/copilot-kit/CopilotCommandBar.js";

afterEach(cleanup);

const labels = () => screen.getAllByRole("button").map((button) => button.textContent?.trim());

describe("CopilotRunControls (operator 15/12: one Start/Pause/Stop in every copilot)", () => {
  it.each<[CopilotRunState, boolean, string[]]>([
    ["IDLE", false, ["Start"]],
    ["STOPPED", false, ["Start"]],
    ["RUNNING", false, ["Pause", "Stop"]],
    ["PAUSED", false, ["Resume", "Stop"]],
    ["RUNNING", true, ["Pause"]],
    ["PAUSED", true, ["Start"]],
  ])("%s (noStop %s) shows icon + label buttons %j", (state, noStop, expected) => {
    render(<CopilotRunControls state={state} noStop={noStop} onRun={vi.fn()} />);
    expect(labels()).toEqual(expected);
    for (const button of screen.getAllByRole("button")) expect(button.querySelector("svg")).toBeTruthy();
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
