import { describe, expect, it } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { InMemoryNousPaneChecksRepository } from "@space/db";
import { createNousPaneWatch } from "../src/nous/pane-watch.js";
import { unchangedCheck } from "../src/nous/pane-check-unchanged.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

// Operator-approved 18/12 (Pane Watch 24 h: 242 of 387 checks of unchanged panes came before they were due).
const owner = "user:operator";
const bruno = { id: "room:bruno0001", name: "Bruno", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const pane = (id: string, name: string) => ({ id, roomId: bruno.id, paneName: name, title: name, mode: "BROWSER", isClosed: false }) as unknown as Pane;
const finn = pane("pane:finn0001", "Finn"), jack = pane("pane:jack0001", "Jack");
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const check = (minutes: number, nextIn: number | null) => ({ paneId: finn.id, roomId: bruno.id, checkedAt: ago(minutes), verdict: "WAITING_DATE" as const, note: null,
  nextCheckAt: nextIn === null ? null : ago(minutes - nextIn) });

describe("a same-verdict check of an unchanged pane before it is due", () => {
  it("records nothing only when the verdict is the same, Pane Watch saw no change since and the check is not due", () => {
    const now = Date.now();
    expect(unchangedCheck(check(10, 30), ago(40), "WAITING_DATE", now)).toContain("nothing recorded");
    expect(unchangedCheck(check(10, 30), ago(5), "WAITING_DATE", now)).toBeNull(); // changed since the check
    expect(unchangedCheck(check(10, 30), ago(40), "BLOCKED", now)).toBeNull(); // a new verdict
    expect(unchangedCheck(check(10, 30), null, "WAITING_DATE", now)).toBeNull(); // never observed by Pane Watch
    expect(unchangedCheck(check(40, 30), ago(60), "WAITING_DATE", now)).toBeNull(); // its next check is due
    expect(unchangedCheck(check(65, 240), ago(90), "WAITING_DATE", now)).toBeNull(); // the 15/12 60-minute hold
    expect(unchangedCheck(check(20, null), ago(30), "WAITING_DATE", now)).toContain("nothing recorded"); // 30/60 rule, 30 read
    expect(unchangedCheck(check(35, null), ago(40), "WAITING_DATE", now)).toBeNull();
    expect(unchangedCheck(null, ago(40), "WAITING_DATE", now)).toBeNull();
  });

  it("space_pane_checked keeps the standing check of the unchanged pane and records the changed one", async () => {
    const repository = new InMemoryNousPaneChecksRepository();
    await repository.record(owner, { paneId: finn.id, roomId: bruno.id, at: ago(10), verdict: { verdict: "WAITING_DATE", note: "visa", nextCheckAt: ago(-50) } });
    await repository.record(owner, { paneId: jack.id, roomId: bruno.id, at: ago(10), verdict: { verdict: "WAITING_DATE", note: "build", nextCheckAt: ago(-50) } });
    const changed: Record<string, string> = { [finn.id]: ago(30), [jack.id]: ago(2) };
    const tools = createNousTools({ paneWatch: createNousPaneWatch({ repository }), rooms: async () => [bruno], listPanes: async () => [finn, jack],
      paneChangedAt: async (_owner: string, paneId: string) => changed[paneId] ?? null } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:u1", callId: "toolu_u", traceId: "trace:u" };

    expect(await tools.execute("space_pane_checked", { room: "Bruno", pane: "Finn", verdict: "WAITING_DATE", note: "visa", nextCheckInMinutes: 30 }, ctx))
      .toMatchObject({ ok: true, display: "Unchanged Finn in Bruno: WAITING_DATE stands" });
    await tools.execute("space_pane_checked", { room: "Bruno", pane: "Jack", verdict: "WAITING_DATE", note: "build retried", nextCheckInMinutes: 30 }, ctx);
    const checks = new Map((await repository.list(owner)).map((row) => [row.paneId, row]));
    expect(checks.get(finn.id)).toMatchObject({ note: "visa" });
    expect(Date.now() - Date.parse(checks.get(finn.id)!.checkedAt)).toBeGreaterThan(9 * 60_000);
    expect(checks.get(jack.id)).toMatchObject({ note: "build retried" });
  });
});
