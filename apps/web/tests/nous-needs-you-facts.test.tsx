import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpaceNotification } from "@space/contracts";
import { NousNeedsYou, needsYouFacts } from "../src/features/nous/NousNeedsYou.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

// Operator 7/12 («Πες μου τι αφορά αυτό;; και αν χρειάζεται τα προσωπικά μου στοιχεία ή της εταιρείας»): every row says what it is and whose data.
const card = (id: string, payload: Record<string, unknown>): SpaceNotification => ({
  id: `notification:${id}`, ownerUserId: "user:operator", roomId: "room:alex00000001", paneId: null, source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION",
  title: id, body: "Enter the payout bank account", link: null, dedupeKey: null, status: "OPEN", payload, createdAt: "2026-12-07T06:00:00.000Z",
  updatedAt: "2026-12-07T06:00:00.000Z", readAt: null, ackedAt: null, resolvedAt: null
} as unknown as SpaceNotification);
const bank = card("bank", { items: [{ text: "Enter the payout bank account", about: "UnboxExpert affiliate account at Boostiny", dataOwner: "COMPANY", company: "INTRATRADE" }] });
const old = card("old", { items: [{ text: "Sign in to GitHub" }] });

beforeEach(() => {
  installSpaceRuntime(liveRuntime);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) === "/api/nous/pane-board"
    ? Response.json({ board: { rooms: [], paused: null, callsToday: 0, settings: {}, generatedAt: "2026-12-07T06:00:00.000Z" } }) : Response.json({})));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Needs you: what it is and data needed on every row", () => {
  it("reads the item's about and dataOwner, and says not stated for records made before", () => {
    expect(needsYouFacts(bank)).toEqual({ about: "UnboxExpert affiliate account at Boostiny", data: "Company", company: "INTRATRADE" });
    expect(needsYouFacts(old)).toEqual({ about: null, data: null, company: null });
    expect(needsYouFacts(card("bad", { items: [{ dataOwner: "SOMEONE" }] })).data).toBeNull();
  });
  // Plan clipboard:wPbwNNNHg2q7 stage 3: the list shows the shared card face (Subject, From, Why you; Data needed only when stated).
  it("shows the card's face inside each card, under its question (22/12: above it, it read as the previous card's)", () => {
    const { container } = render(<NousNeedsYou requests={[bank, old]} />);
    const facts = [...container.querySelectorAll(".ny-card > .ny-head ~ .ny-about")].map((element) => element.textContent);
    expect(facts).toContain("Subject: UnboxExpert affiliate account at BoostinyFrom: NousWhy you: Nobody stated why this needs youData needed: Company (INTRATRADE)");
    expect(facts).toContain("Subject: Nobody stated what this is aboutFrom: NousWhy you: Nobody stated why this needs you");
  });
});
