import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const draft = { id: "cagent:abcdef", prompt: "digest", status: "DRAFT", questions: [], paneIds: [], updatedAt: "",
  spec: { name: "Morning digest", persona: "You write a digest.", runtime: "cli:claude", model: null, skills: [], tools: ["space_browser"], autonomy: "ASSIST" } };
const apiMock = vi.hoisted(() => ({
  customAgents: vi.fn(async () => ({ data: [] })),
  createCustomAgent: vi.fn(),
  answerCustomAgent: vi.fn(),
  approveCustomAgent: vi.fn(),
  launchCustomAgent: vi.fn(),
  deleteCustomAgent: vi.fn()
}));
vi.mock("../src/api.js", () => ({ api: apiMock }));

import { CustomAgentDialog } from "../src/features/custom-agents/CustomAgentDialog.js";

it("previews the spec, opens a pane only after Approve", async () => {
  apiMock.createCustomAgent.mockResolvedValue({ agent: draft });
  apiMock.approveCustomAgent.mockResolvedValue({ agent: { ...draft, status: "APPROVED" } });
  apiMock.launchCustomAgent.mockResolvedValue({ agent: draft, paneId: "pane:p1" });
  const onClose = vi.fn();
  render(<CustomAgentDialog roomId="room:r1" onClose={onClose} />);
  fireEvent.change(screen.getByLabelText("Describe the agent"), { target: { value: "Make me a digest agent" } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await screen.findByText("Morning digest");
  expect(screen.getByText("space_browser")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Open in this room" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  fireEvent.click(await screen.findByRole("button", { name: "Open in this room" }));
  await waitFor(() => expect(apiMock.launchCustomAgent).toHaveBeenCalledWith("cagent:abcdef", "room:r1"));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});
