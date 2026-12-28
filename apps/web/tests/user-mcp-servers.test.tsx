import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UserMcpServers } from "../src/features/agent-tools/UserMcpServers.js";

const api = vi.hoisted(() => ({ userMcpServers: vi.fn(), addUserMcpServer: vi.fn(), removeUserMcpServer: vi.fn() }));
vi.mock("../src/api.js", () => ({ api }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("adds a server, keeps the form when the server refuses, and removes one", async () => {
  const row = { name: "docs", url: "https://mcp.example.com/mcp", hasKey: true, createdAt: "2026-12-24T00:00:00.000Z" };
  api.userMcpServers.mockResolvedValue({ servers: [] });
  api.addUserMcpServer.mockRejectedValueOnce(new Error("The MCP server refused the connection: it needs a valid key.")).mockResolvedValue({ ok: true, toolCount: 2 });
  api.removeUserMcpServer.mockResolvedValue({ ok: true, removed: true });
  render(<UserMcpServers />);
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
  fireEvent.change(field("Name"), { target: { value: "docs" } });
  fireEvent.change(field("Address"), { target: { value: row.url } });
  fireEvent.submit(field("Name").form!);
  expect((await screen.findByRole("alert")).textContent).toContain("needs a valid key");
  expect(field("Name").value).toBe("docs");

  fireEvent.change(field("Key (optional)"), { target: { value: "secret" } });
  api.userMcpServers.mockResolvedValue({ servers: [row] });
  fireEvent.submit(field("Name").form!);
  expect((await screen.findByRole("status")).textContent).toBe("docs added with 2 tools. Every agent can use it now.");
  expect(api.addUserMcpServer).toHaveBeenLastCalledWith({ name: "docs", url: row.url, key: "secret" });
  expect(field("Key (optional)").value).toBe("");

  api.userMcpServers.mockResolvedValue({ servers: [] });
  fireEvent.click(screen.getByRole("button", { name: "Remove docs" }));
  await waitFor(() => expect(screen.queryByText(row.url)).toBeNull());
  expect(api.removeUserMcpServer).toHaveBeenCalledWith("docs");
});
