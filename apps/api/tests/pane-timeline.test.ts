import { describe, expect, it } from "vitest";
import { InMemoryNousPaneWatchRepository } from "@space/db";
import { renderDailyReview } from "../src/nous/daily-review.js";
import { paneTimeline, paneTimelineLines, paneWatchChanges, paneWatchReviewLines, parkedByNous, parkedPastDate, parkedPastDateLine, parkedUnfinished } from "../src/nous/pane-timeline.js";

describe("Pane Watch step 4: a pane's timeline and every pane's change beside Nous's check", () => {
  it("reads the pane's own audit rows without the per-click browser ones, and says which panes changed since Nous's check", async () => {
    const asked: unknown[] = [];
    const store = { listAuditEventsSince: async (input: unknown) => (asked.push(input), [
      { id: "a3", createdAt: "2026-12-15T09:10:00.000Z", action: "pane.close", metadata: { closedBy: "SPACE_CONTROL" } },
      { id: "a2", createdAt: "2026-12-15T09:05:00.000Z", action: "pane.cli.browser_action.executed", metadata: {} },
      { id: "a1", createdAt: "2026-12-15T09:00:00.000Z", action: "pane.watch.change", metadata: { changed: ["state", "report"], version: 3, state: "done" } }
    ]) };
    const entries = await paneTimeline(store as never, "pane:andy0001", "2026-12-01T00:00:00.000Z");
    expect(asked).toEqual([{ actions: [], since: "2026-12-01T00:00:00.000Z", targetId: "pane:andy0001" }]);
    expect(paneTimelineLines(entries, (iso) => iso.slice(11, 16))).toEqual(["- 09:10 pane.close by SPACE_CONTROL", "- 09:00 pane.watch.change state, report (v3, done)"]);

    const repository = new InMemoryNousPaneWatchRepository();
    await repository.save("user:o", { paneId: "pane:andy0001", roomId: "room:r", parts: {}, version: 3, changedAt: "2026-12-15T09:00:00.000Z", changed: ["state"] });
    await repository.save("user:o", { paneId: "pane:bea00001", roomId: "room:r", parts: {}, version: 1, changedAt: "2026-12-15T08:00:00.000Z", changed: ["new"] });
    const check = (paneId: string, checkedAt: string) => ({ paneId, roomId: "room:r", checkedAt, verdict: null, note: null, nextCheckAt: null });
    const rows = await paneWatchChanges(repository, [check("pane:andy0001", "2026-12-15T08:30:00.000Z"), check("pane:bea00001", "2026-12-15T08:30:00.000Z")], "user:o", Date.parse("2026-12-15T09:30:00.000Z"));
    expect(rows.map((row) => [row.paneId, row.changedSinceCheck])).toEqual([["pane:andy0001", true], ["pane:bea00001", false]]);
  });
});

describe("Pane Watch steps 9 and 11: parked panes past their date, and the daily review's section", () => {
  const H = 3_600_000;
  const at = Date.parse("2026-12-15T12:00:00.000Z");
  const iso = (ms: number) => new Date(ms).toISOString();
  const check = (paneId: string, roomId: string, nextCheckAt: string, verdict = "WAITING_DATE") => ({ paneId, roomId, checkedAt: iso(at - 20 * H), verdict, note: "nightly import", nextCheckAt });
  const pane = (id: string, isClosed = false) => ({ id, isClosed });

  it("lists a closed pane whose WAITING_DATE passed 1-24 h ago; an open pane, a fresh or old date, another verdict and an unsampled room are not listed", () => {
    const rooms = [{ room: { id: "room:a", name: "Main" }, sample: { data: [pane("pane:open"), pane("pane:shut", true)] } }, { room: { id: "room:b", name: "Lab" }, sample: null }];
    const checks = [check("pane:shut", "room:a", iso(at - 2 * H)), check("pane:gone", "room:a", iso(at - 5 * H)), check("pane:open", "room:a", iso(at - 2 * H)),
      check("pane:soon", "room:a", iso(at - 0.5 * H)), check("pane:old", "room:a", iso(at - 25 * H)), check("pane:kept", "room:a", iso(at - 2 * H), "KEEP_OPEN"), check("pane:lab", "room:b", iso(at - 2 * H))];
    const parked = parkedPastDate(rooms as never, checks, at);
    expect(parked.map((each) => each.paneId)).toEqual(["pane:shut", "pane:gone"]);
    expect(parkedPastDateLine(parked, (id) => id === "room:a" ? "Main" : id)).toMatch(/^Parked panes past their date, still closed: pane:shut in Main \(waited until .*nightly import\); pane:gone in Main .*space_send_to_pane reopens/);
    expect(parkedPastDateLine([], () => "")).toBeNull();
  });

  it("keeps only the panes Nous closed before their date (live check 15/12: the operator's closes and closes after the date were listed), looking each close up once", async () => {
    const date = iso(at - 2 * H);
    const closes: Record<string, { by: string; at: number }> = { "pane:nous": { by: "SPACE_CONTROL", at: at - 5 * H }, "pane:op": { by: "OPERATOR_UI", at: at - 5 * H }, "pane:late": { by: "SPACE_CONTROL", at: at - H } };
    let lookups = 0;
    const store = { findLatestAuditEvent: async ({ targetId }: { targetId: string }) => (lookups++, closes[targetId]
      ? { id: targetId, action: "pane.close", targetId, createdAt: iso(closes[targetId]!.at), metadata: { closedBy: closes[targetId]!.by } } : null) };
    const cache = new Map();
    const checks = ["pane:nous", "pane:op", "pane:late", "pane:none"].map((id) => check(id, "room:a", date));
    expect((await parkedByNous(store as never, checks, cache)).map((each) => each.paneId)).toEqual(["pane:nous"]);
    expect((await parkedByNous(store as never, checks.slice(0, 1), cache)).map((each) => each.paneId)).toEqual(["pane:nous"]);
    expect(lookups).toBe(4);
    expect(cache.size).toBe(1);
  });

  it("leaves out a pane whose newest report is a done with nothing left; work left, no left named, no report or a failed read keep it", async () => {
    const reports: Record<string, { status: string; at: string; left?: string[] | null }> = {
      "pane:finished": { status: "DONE", at: iso(at), left: [] }, "pane:left": { status: "DONE", at: iso(at), left: ["measure"] }, "pane:unnamed": { status: "DONE", at: iso(at), left: null }, "pane:waiting": { status: "WAITING", at: iso(at) } };
    const checks = [...Object.keys(reports), "pane:silent", "pane:unread"].map((id) => check(id, "room:a", iso(at - 2 * H)));
    const kept = await parkedUnfinished(checks, async (paneId) => { if (paneId === "pane:unread") throw new Error("db"); return reports[paneId] ?? null; });
    expect(kept.map((each) => each.paneId)).toEqual(["pane:left", "pane:unnamed", "pane:waiting", "pane:silent", "pane:unread"]);
  });

  it("counts the owner's changes (not first sightings), closes by actor, ends and resumes, and renders them under the review's Pane Watch heading", () => {
    const event = (action: string, roomId: string, metadata: Record<string, unknown> = {}, targetId = "pane:a") => ({ id: action, action, targetId, createdAt: iso(at), metadata: { roomId, ...metadata } });
    const lines = paneWatchReviewLines({ roomIds: new Set(["room:a"]), checks: 9, parked: null, events: [
      event("pane.watch.change", "room:a", { changed: ["state"] }), event("pane.watch.change", "room:a", { changed: ["report"] }, "pane:b"), event("pane.watch.change", "room:a", { changed: ["new"] }),
      event("pane.watch.change", "room:other", { changed: ["state"] }), event("pane.close", "room:a", { closedBy: "SPACE_CONTROL" }), event("pane.close", "room:a", { closedBy: "OPERATOR_UI" }),
      event("pane.close", "room:a", { closedBy: "BROWSER_REAPER" }), event("pane.ended", "room:a"), event("pane.cli.resume", "room:a")] as never });
    expect(lines).toEqual([
      "- Changes seen: 2 on 2 panes; your pane checks (space_pane_checked): 9. A check of a pane unchanged since your last is the waste Pane Watch removes.",
      "- Closes: 3 (1 by you, 1 by the operator, 1 by Space); ended: 1; resumed: 1.",
      "- No parked pane past its date."]);
    const text = renderDailyReview({ facts: [], decisions: [], paneWatch: lines, since: iso(at - 24 * H), day: "2026-12-15", hour: 3 });
    expect(text).toContain("## Pane Watch and pane closes (operator 15/12");
    expect(text).toContain("locked like Warm: a code cause goes to queue.md");
    expect(renderDailyReview({ facts: [], decisions: [], since: iso(at - 24 * H), day: "2026-12-15", hour: 3 })).not.toContain("## Pane Watch");
  });
});
