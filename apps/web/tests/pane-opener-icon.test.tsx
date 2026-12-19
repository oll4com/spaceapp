import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Pane } from "@space/contracts";
import { PaneOpenerIcon, paneOpener } from "../src/features/pane-card/PaneOpenerIcon.js";

// Operator 19/12: the header shows who opened the pane, as its color does.
describe("pane opener icon", () => {
  it("names the opener by color: Nous blue, an Engineer worker red, the operator yellow, a Task or agent purple; others none", () => {
    const label = (categoryColor: Pane["categoryColor"], role?: "WORKER") => paneOpener({ categoryColor, engineerCopilotMetadata: role ? { version: 1, role } as never : null })?.label ?? null;
    expect([label("blue"), label("red", "WORKER"), label("red"), label("yellow"), label("purple"), label("green"), label(null)]).toEqual([
      "Opened by Nous", "Opened by the Engineer Copilot", null, "Opened by you", "Opened by a Task or an agent", null, null,
    ]);
  });
  it("renders the icon with its label in the pane's color", () => {
    render(<PaneOpenerIcon pane={{ categoryColor: "yellow" } as Pane} />);
    expect(screen.getByRole("img", { name: "Opened by you" }).getAttribute("data-category-color")).toBe("yellow");
  });
});
