import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const apiMock = vi.hoisted(() => ({ listApiTokens: vi.fn(), createApiToken: vi.fn(), revokeApiToken: vi.fn() }));
vi.mock("../src/api.js", () => ({ api: apiMock }));
const { ApiTokensManager } = await import("../src/features/auth/ApiTokensManager.js");

// Settings > Account > API tokens (plan clipboard:DoAIw4vesYt7 step 2): send_prompt is off until switched on; the token shows once.
const at = new Date().toISOString();
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe("ApiTokensManager", () => {
  it("creates a read-only token by default, shows it once, kept out of the Space clipboard, and revokes it", async () => {
    apiMock.listApiTokens.mockResolvedValue({ tokens: [] });
    apiMock.createApiToken.mockResolvedValue({ token: "spaceapp_pat_secret", apiToken: { id: "apitoken:1", name: "Laptop", scopes: ["read"], createdAt: at, expiresAt: at, lastUsedAt: null } });
    apiMock.revokeApiToken.mockResolvedValue({ revoked: true });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<ApiTokensManager />);
    expect(await screen.findByText("No API token yet.")).toBeTruthy();
    expect((screen.getByRole("switch", { name: "Allow sending prompts to agent panes" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.change(screen.getByPlaceholderText("e.g. Claude Code on my laptop"), { target: { value: " Laptop " } });
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));
    await waitFor(() => expect(apiMock.createApiToken).toHaveBeenCalledWith({ name: "Laptop", sendPrompt: false, expiresInDays: 90 }));
    const shown = await screen.findByDisplayValue("spaceapp_pat_secret");
    expect(shown.closest("[data-space-clipboard-capture='off']")).toBeTruthy();
    // The pairing mask is the one agents' captures and recordings blur (browser-sessions.ts PAIRING_MASK_CSS).
    expect(shown.closest("[data-sensitive-masked='pairing']")).toBeTruthy();
    expect(screen.getByText(/reads only/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByDisplayValue("spaceapp_pat_secret")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Revoke Laptop" }));
    await waitFor(() => expect(apiMock.revokeApiToken).toHaveBeenCalledWith("apitoken:1"));
    expect(await screen.findByText("No API token yet.")).toBeTruthy();
  });

  it("hides itself where the server refuses the list", async () => {
    apiMock.listApiTokens.mockRejectedValue(new Error("403"));
    const { container } = render(<ApiTokensManager />);
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });
});
