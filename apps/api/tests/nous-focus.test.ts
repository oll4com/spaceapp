import { describe, expect, it } from "vitest";
import { eventSchema, type Pane, type Room } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceEventBus, makeSpaceId } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { createNousPaneNotices, focusPaneSchema } from "../src/nous/pane-notices.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

// Needs you (operator request 2026-10-24): the card is the focus. space_focus_pane is space_notify_operator for one pane with one item.
const owner = "user:operator";
const room = { id: "room:focus000001", name: "Main", ownerUserId: owner } as Room;
const pane = { id: "pane:focus000001", roomId: room.id, title: "Freelance", paneName: "Emma", isClosed: false } as Pane;

const checked = ["Vault: no login for Upwork"];

describe("space_focus_pane", () => {
  it("raises the pane's card (NOUS NEEDS_HANDS, one open per pane) with the reason as its item; the same reason again changes nothing", async () => {
    const repository = new InMemorySpaceNotificationsRepository();
    const notifications = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    const tools = createNousTools({ paneNotices: createNousPaneNotices({ notifications }), rooms: async () => [room], listPanes: async () => [pane] } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:f1", callId: "toolu_f", traceId: "trace:f" };
    const first = await tools.execute("space_focus_pane", { hands: "SIGN_IN", room: "Main", pane: "Emma", reason: "CAPTCHA on Upwork", about: "Upwork: the freelance job site, our own Upwork account", why: "Only the operator can do this synthetic step himself", checked, steps: ["Open https://www.upwork.com/nx/find-work/ in Emma's browser", "Tick the Cloudflare box"] }, ctx);
    expect(first.ok).toBe(true);
    const open = () => repository.list(owner, { status: "OPEN", limit: 10 });
    expect(await open()).toHaveLength(1);
    // 12/12 (needs-you plan stage 2): the stored title is the card's subject (its item's `about`); "Emma needs you" stays as payload.raisedTitle and Emma in the brief's origin.
    expect((await open())[0]).toMatchObject({ source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", title: "Upwork: the freelance job site, our own Upwork account",
      payload: { raisedTitle: "Emma needs you", brief: { subject: "Upwork: the freelance job site, our own Upwork account", origin: { source: "NOUS" } } }, body: "• Upwork: the freelance job site, our own Upwork account\n  CAPTCHA on Upwork\n  1. Open https://www.upwork.com/nx/find-work/ in Emma's browser\n  2. Tick the Cloudflare box\n\nChecked first:\n• Vault: no login for Upwork",
      paneId: pane.id, roomId: room.id, dedupeKey: `nous:pane:${pane.id}`, link: { roomId: room.id, paneId: pane.id } });
    const again = await tools.execute("space_focus_pane", { hands: "SIGN_IN", room: "Main", pane: "Emma", reason: "CAPTCHA on Upwork", about: "Upwork: the freelance job site, our own Upwork account", why: "Only the operator can do this synthetic step himself", checked, steps: ["Open https://www.upwork.com/nx/find-work/ in Emma's browser", "Tick the Cloudflare box"] }, ctx);
    expect(again.result).toContain("Unchanged");
    expect(await open()).toHaveLength(1);
    // 13/11 nous_msg:83c0acb8: a hands reason that opens no page (no link, no target) raises nothing.
    expect(await tools.execute("space_focus_pane", { hands: "SIGN_IN", room: "Main", pane: "Emma", reason: "Sign in to Upwork", checked }, ctx)).toMatchObject({ ok: false, refused: true });
    const changed = await tools.execute("space_focus_pane", { hands: "SIGN_IN", room: "Main", pane: "Emma", reason: "Sign in to Upwork", about: "Upwork: the freelance job site, our own Upwork account", why: "Only the operator can do this synthetic step himself", checked, target: "url:https://www.upwork.com/ab/account-security/login" }, ctx);
    expect(changed.display).toContain("Updated");
    expect(await open()).toHaveLength(1);
    expect((await open())[0]).toMatchObject({ body: "• Upwork: the freelance job site, our own Upwork account\n  Sign in to Upwork\n\nChecked first:\n• Vault: no login for Upwork" });
    expect(await tools.execute("space_focus_pane", { hands: "SIGN_IN", room: "Main", pane: "Zed", reason: "x", checked }, ctx)).toMatchObject({ ok: false });
  });

  it("needs a reason that fits the card's item", () => {
    expect(focusPaneSchema.safeParse({ room: "Main", pane: "Emma" }).success).toBe(false);
    expect(focusPaneSchema.safeParse({ hands: "SIGN_IN", room: "Main", pane: "Emma", reason: "Sign in to Upwork", checked }).success).toBe(true);
    expect(focusPaneSchema.safeParse({ hands: "SIGN_IN", room: "Main", pane: "Emma", reason: "x".repeat(201), checked }).success).toBe(false);
    // Ask last (goal ee5a573e): without what was checked first the focus request is refused.
    expect(focusPaneSchema.safeParse({ room: "Main", pane: "Emma", reason: "Sign in to Upwork" }).success).toBe(false);
  });
});
