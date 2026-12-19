import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NousDecisionFileCard } from "../src/features/nous/NousDecisionFileCard.js";
import { AgentFileMentionContext } from "../src/features/terminal-pane/AgentFileLinks.js";

afterEach(cleanup);

// Operator 18/12: a decision's PDF showed "a application/pdf file of 93,254 bytes" instead of the file.
describe("NousDecisionFileCard", () => {
  it("shows a PDF inline with its size in MB and opens the Agent Files preview", () => {
    const openHref = vi.fn(() => true);
    render(<AgentFileMentionContext.Provider value={{ openHref } as never}>
      <NousDecisionFileCard fileRef="artifact:bCN12Ev7s8qo" file={{ name: "report.pdf", mimeType: "application/pdf", size: 93_254, preview: "PDF" }} />
    </AgentFileMentionContext.Provider>);
    expect(screen.getByText("PDF · 0.09 MB")).toBeTruthy();
    expect(screen.getByTitle("Preview of report.pdf").getAttribute("src")).toBe("/api/artifacts/artifact%3AbCN12Ev7s8qo/preview");
    fireEvent.click(screen.getByRole("button", { name: /Open preview/ }));
    expect(openHref).toHaveBeenCalledWith("/api/artifacts/artifact%3AbCN12Ev7s8qo/download");
  });
});
