// Plan clipboard:va__qa_eBMYr §3 (operator 27/11): an open hands card says what its place looks like now.
import { describe, expect, it } from "vitest";
import type { BrowserHandoffRequest, SpaceNotification } from "@space/contracts";
import type { PaneReport } from "@space/db";
import { askLive, createAskLive } from "../src/inbox/ask-live.js";

const now = Date.parse("2026-11-27T05:00:00.000Z");
const handoff = (status: string, expiresAt: string) => ({ status, expiresAt, expiredAt: null }) as never;

describe("a hands card's live state", () => {
  it("names the first thing that stops the operator, else READY", () => {
    const open = { paneOpen: true, pageOpen: true, handoff: null, report: null };
    expect(askLive(open, now)).toEqual({ state: "READY", line: "The page is open and waits for you." });
    expect(askLive({ ...open, pageOpen: null }, now).line).toBe("The pane is open and waits for you.");
    expect(askLive({ ...open, handoff: handoff("REQUESTED", "2026-11-27T05:30:00.000Z") }, now)).toMatchObject({ state: "READY", until: "2026-11-27T05:30:00.000Z" });
    // The sweep that marks a handoff EXPIRED runs after its time: a held one past it has run out already.
    expect(askLive({ ...open, handoff: handoff("REQUESTED", "2026-11-27T04:09:19.057Z") }, now)).toMatchObject({ state: "EXPIRED", at: "2026-11-27T04:09:19.057Z" });
    expect(askLive({ ...open, handoff: { status: "EXPIRED", expiresAt: "2026-11-27T04:09:19.057Z", expiredAt: "2026-11-27T04:09:26.711Z" } }, now)).toMatchObject({ state: "EXPIRED", at: "2026-11-27T04:09:26.711Z" });
    expect(askLive({ ...open, handoff: handoff("COMPLETED", "2026-11-27T04:09:19.057Z") }, now).state).toBe("READY");
    expect(askLive({ ...open, pageOpen: false, handoff: handoff("EXPIRED", "2026-11-27T04:09:19.057Z") }, now).state).toBe("PAGE_GONE");
    expect(askLive({ ...open, pageOpen: false, report: { at: "2026-11-27T04:30:00.000Z", status: "PROGRESS", summary: "Signed in with the saved login (nous_msg:abc12345)" } }, now))
      .toEqual({ state: "MOVED_ON", line: "Signed in with the saved login", at: "2026-11-27T04:30:00.000Z" });
    expect(askLive({ ...open, paneOpen: false, report: { at: "2026-11-27T04:30:00.000Z", status: "DONE", summary: "x" } }, now).state).toBe("PANE_CLOSED");
    expect(askLive({ ...open, paneOpen: null }, now)).toEqual({ state: "PANE_GONE", line: "The pane was deleted." });
  });

  // Operator 17/12: Jack's carried card for a deleted pane in a deleted room offered "Reopen the pane", which could only fail.
  it("tells a closed pane's carried card whether its pane still exists", async () => {
    const carried = { id: "notification:carried", ownerUserId: "user:operator", source: "NOUS", kind: "SIGN_IN", severity: "ATTENTION", status: "OPEN", roomId: null, paneId: null,
      title: "Jack works on it", body: "", link: { roomId: "room:gone" }, dedupeKey: "nous:closed-pane:pane:jack", createdAt: "2026-12-12T11:48:11.230Z",
      payload: { ask: { question: "Tell me when done", answer: { kind: "NOUS" } } } } as unknown as SpaceNotification;
    const state = async (open: boolean | null) => {
      const asked: string[] = [];
      const read = createAskLive({ notifications: { get: async () => carried }, paneOpen: async (id) => { asked.push(id); return open; },
        places: () => async () => ({ page: false, place: null, url: null }), handoffs: async () => [], reports: async () => [] });
      return { state: (await read("user:operator", [carried.id])).get(carried.id)?.state, asked };
    };
    expect(await state(null)).toEqual({ state: "PANE_GONE", asked: ["pane:jack"] });
    expect((await state(false)).state).toBe("PANE_CLOSED");
    expect((await state(true)).state).toBe("PANE_CLOSED");
  });

  // The card of 27/11: Jack (a CLI) asked at 03:39 for a sign-in in the room's browser pane, whose handoff ran out at 04:09.
  const card = { id: "notification:jack", ownerUserId: "user:operator", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", status: "OPEN", roomId: "room:df", paneId: "pane:jack",
    title: "Jack needs you", body: "", link: { roomId: "room:df", paneId: "pane:jack" }, dedupeKey: "agent:needs-you:pane:jack", createdAt: "2026-11-27T03:39:26.794Z",
    payload: { alertAt: "2026-11-27T03:39:20.000Z", planId: "clipboard:plan-a", browserPage: { roomId: "room:df", paneId: "pane:browser", target: "tab:T1" } } } as unknown as SpaceNotification;
  const expired = { paneId: "pane:browser", status: "EXPIRED", expiresAt: "2026-11-27T04:09:19.057Z", expiredAt: "2026-11-27T04:09:26.711Z" } as BrowserHandoffRequest;
  const report = (over: Partial<PaneReport>) => ({ paneId: "pane:jack", at: "2026-11-27T04:30:00.000Z", status: "PROGRESS", summary: "Went on with the export", planId: null, ...over }) as PaneReport;
  const live = async (over: { handoffs?: BrowserHandoffRequest[]; reports?: PaneReport[]; page?: boolean; get?: SpaceNotification | null } = {}) => {
    const rooms: string[] = [];
    const read = createAskLive({ notifications: { get: async () => over.get === undefined ? card : over.get }, paneOpen: async () => true, now: () => now,
      places: () => async () => ({ page: true, place: over.page === false ? null : { roomId: "room:df", paneId: "pane:browser", target: "tab:T1" }, url: null }),
      handoffs: async (roomId) => { rooms.push(roomId); return over.handoffs ?? [expired]; }, reports: async () => over.reports ?? [] });
    return { state: (await read("user:operator", [card.id])).get(card.id)?.state, rooms };
  };

  it("reads the handoff of the browser pane holding the card's page, and only one that was live when the card asked", async () => {
    expect(await live()).toEqual({ state: "EXPIRED", rooms: ["room:df"] });
    expect((await live({ handoffs: [{ ...expired, paneId: "pane:other" }] })).state).toBe("READY");
    expect((await live({ handoffs: [{ ...expired, expiresAt: "2026-11-26T04:09:19.057Z" }] })).state).toBe("READY");
    expect((await live({ page: false })).state).toBe("PAGE_GONE");
  });

  it("follows the agent's later work on the same plan, never a wait, an earlier report or another plan's", async () => {
    // nous_msg:2b5890bf: later work closes the wait only once its page is gone; while the page is open it stays the handoff's state.
    expect((await live({ reports: [report({})] })).state).toBe("EXPIRED");
    expect((await live({ reports: [report({})], page: false })).state).toBe("MOVED_ON");
    expect((await live({ reports: [report({ planId: "clipboard:plan-a", status: "DONE" })] })).state).toBe("MOVED_ON");
    for (const other of [report({ status: "WAITING" }), report({ status: "HEARTBEAT" }), report({ at: "2026-11-27T03:39:20.000Z" }), report({ planId: "clipboard:plan-b" }), report({ paneId: "pane:max" })]) {
      expect((await live({ reports: [other] })).state).toBe("EXPIRED");
    }
  });

  // nous_msg:2b5890bf (5/12 20:24 BKK): Leo's SaaSHub hCaptcha card lost Go to "It no longer needs me" on his PROGRESS report a minute later.
  it("keeps a CAPTCHA card READY with Go while its page waits, the later PROGRESS report only as info", async () => {
    const saashub = { ...card, id: "notification:75a33b15187f4eefaa107d93", source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", paneId: "pane:browser",
      title: "SaaSHub: hCaptcha image puzzle on the Register page (www.saashub.com/register), solve it and click Register.", createdAt: "2026-12-05T13:24:54.986Z",
      link: { roomId: "room:df", paneId: "pane:browser", target: "tab:F4BD6325ED88157D2967069E08A32BB5" },
      payload: { ask: { question: "Solve the check on saashub.com", options: ["Go now"], recommended: "Go now", answer: { kind: "PANE" } } } } as unknown as SpaceNotification;
    const progress = report({ paneId: "pane:browser", at: "2026-12-05T13:25:02.046Z", summary: "Directory programme: SaaSHub sign-up waits on one hCaptcha, 0 listings live yet" });
    const read = createAskLive({ notifications: { get: async () => saashub }, paneOpen: async () => true, now: () => Date.parse("2026-12-05T13:26:00.000Z"),
      places: () => async () => ({ page: true, place: { roomId: "room:df", paneId: "pane:browser", target: saashub.link.target! }, url: null }),
      handoffs: async () => [{ paneId: "pane:browser", status: "REQUESTED", expiresAt: "2026-12-05T13:39:54.986Z", expiredAt: null } as BrowserHandoffRequest],
      reports: async () => [progress] });
    expect((await read("user:operator", [saashub.id])).get(saashub.id)).toEqual({ state: "READY", line: "The page is open and waits for you.", until: "2026-12-05T13:39:54.986Z",
      report: "Directory programme: SaaSHub sign-up waits on one hCaptcha, 0 listings live yet" });
  });

  it("gives no state to a card that is not an open hands card, and none when a fact cannot be read", async () => {
    expect((await live({ get: null })).state).toBeUndefined();
    expect((await live({ get: { ...card, kind: "MAIL_RECEIVED", source: "MAIL_COPILOT" } as SpaceNotification })).state).toBeUndefined();
    const read = createAskLive({ notifications: { get: async () => card }, paneOpen: async () => { throw new Error("database is away"); }, places: () => async () => ({ page: false, place: null, url: null }),
      handoffs: async () => [], reports: async () => [] });
    expect((await read("user:operator", [card.id])).size).toBe(0);
  });
});
