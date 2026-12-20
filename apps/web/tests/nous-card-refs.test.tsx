import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpaceNotification } from "@space/contracts";

const apiMock = vi.hoisted(() => ({ notification: vi.fn(), markNotificationRead: vi.fn(async () => ({})) }));
vi.mock("../src/api.js", () => ({ api: apiMock }));
const store = vi.hoisted(() => ({ openNeedsYouCard: vi.fn() }));
vi.mock("../src/features/notifications/notification-store.js", () => ({ openNeedsYouCard: store.openNeedsYouCard, useNotificationStore: () => ({ items: [] }) }));

import { cardIdsIn, NousCardRef } from "../src/features/nous/NousCardRef.js";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const card = (status: SpaceNotification["status"], payload: Record<string, unknown> = {}) => ({
  id: "notification:dcfa2bb8aa", ownerUserId: "user:me", roomId: "room:bruno01", paneId: "pane:iris0001", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
  title: "Iris asks", body: "Which one?", link: {}, dedupeKey: null, status, payload, createdAt: "2026-12-08T14:38:00.000Z", updatedAt: "2026-12-08T15:07:00.000Z",
  readAt: null, ackedAt: status === "ACKED" ? "2026-12-08T15:07:00.000Z" : null, resolvedAt: status === "RESOLVED" ? "2026-12-08T16:00:00.000Z" : null
}) as SpaceNotification;

describe("a card a Nous answer names shows its live state (nous_msg:4035f0c5)", () => {
  it("finds each card id once", () => {
    expect(cardIdsIn("notification:be6e368d968e408c9b47febf open; again notification:be6e368d968e408c9b47febf, not xnotification:abcdefgh")).toEqual(["notification:be6e368d968e408c9b47febf"]);
    // 20/12: Nous shortened two ids to 8 hex in an answer and every open of the conversation fetched them as 404s.
    expect(cardIdsIn("notification:69323f1d and notification:be6e368d were closed")).toEqual([]);
  });

  it("open: a click opens it in Needs you", async () => {
    const open = card("OPEN");
    apiMock.notification.mockResolvedValue({ notification: open });
    render(<NousCardRef id={open.id} />);
    fireEvent.click(await screen.findByRole("button", { name: "Card «Iris asks»: open in Needs you" }));
    expect(store.openNeedsYouCard).toHaveBeenCalledWith(open);
  });

  it("answered: when and what the operator answered", async () => {
    apiMock.notification.mockResolvedValue({ notification: card("ACKED", { answer: { text: "Use the second", at: "2026-12-08T15:07:00.000Z" } }) });
    render(<NousCardRef id="notification:dcfa2bb8aa" />);
    expect((await screen.findByText(/^Card «Iris asks»: answered at .+: Use the second$/)).tagName).toBe("P");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("closed: its outcome; a missing card says so instead of a dead id", async () => {
    apiMock.notification.mockResolvedValue({ notification: card("RESOLVED", { resolvedReason: "its page is no longer open" }) });
    render(<NousCardRef id="notification:dcfa2bb8aa" />);
    expect(await screen.findByText(/^Card «Iris asks»: closed at .+: its page is no longer open$/)).toBeTruthy();
    cleanup();
    apiMock.notification.mockRejectedValue(new Error("404"));
    render(<NousCardRef id="notification:gone000001" />);
    expect(await screen.findByText("Card notification:gone000001 was not found")).toBeTruthy();
  });
});
