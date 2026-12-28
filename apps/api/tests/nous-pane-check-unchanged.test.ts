import { describe, expect, it } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { InMemoryNousPaneChecksRepository } from "@space/db";
import { createNousPaneWatch, paneWatchEntries } from "../src/nous/pane-watch.js";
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
    // engproj:XvqAgFoWRgBE (Iris): the same wait naming another date, or its first one, is recorded; the same date is not.
    expect(unchangedCheck(check(10, 30), ago(40), "WAITING_DATE", now, 600)).toBeNull();
    expect(unchangedCheck(check(20, null), ago(30), "WAITING_DATE", now, 600)).toBeNull();
    const at = Date.parse(check(10, 30)!.nextCheckAt!);
    expect(unchangedCheck(check(10, 30), ago(40), "WAITING_DATE", now, (at - now) / 60_000)).toContain("nothing recorded");
  });

  it("a read without a verdict after nextCheckAt spends it: due 30 minutes from the read, not overdue forever (pane:3gKlEksDU7kp, 20/12)", () => {
    const now = Date.now();
    const read = { ...check(10, null), verdict: "BLOCKED" as const, nextCheckAt: ago(180) };
    expect(unchangedCheck(read, ago(40), "BLOCKED", now)).toContain("nothing recorded");
    const [entry] = paneWatchEntries([{ room: bruno, sample: { data: [finn], activity: { [finn.id]: "idle" } } as never }], [read], now);
    expect(entry).toMatchObject({ overdue: false, dueAt: new Date(Date.parse(read.checkedAt) + 30 * 60_000).toISOString() });
    expect(entry!.holdExpired).toBeUndefined();
  });

  it("a recorded read keeps the verdict and old nextCheckAt; spent (equal or older) falls back to 30/60 minutes, a future one stands and still caps at the hold", async () => {
    const now = Date.now(), at = (m: number) => new Date(now + m * 60_000).toISOString();
    const repository = new InMemoryNousPaneChecksRepository();
    await repository.record(owner, { paneId: finn.id, roomId: bruno.id, at: at(-240), verdict: { verdict: "WAITING_DATE", note: null, nextCheckAt: at(-180) } });
    await createNousPaneWatch({ repository, now: () => now - 10 * 60_000 }).read(owner, bruno.id, finn.id);
    const [read] = await repository.list(owner);
    expect(read).toMatchObject({ checkedAt: at(-10), verdict: "WAITING_DATE", nextCheckAt: at(-180) });
    const due = (c: typeof read, state: "idle" | "working") => paneWatchEntries([{ room: bruno, sample: { data: [finn], activity: { [finn.id]: state } } as never }], [c!], now)[0];
    expect(due(read, "idle")).toMatchObject({ overdue: false, dueAt: at(20) });
    expect(due(read, "working")).toMatchObject({ overdue: false, dueAt: at(50) });
    expect(due({ ...read!, nextCheckAt: read!.checkedAt }, "idle")).toMatchObject({ dueAt: at(20) }); // equal is spent
    expect(due({ ...read!, nextCheckAt: at(15) }, "working")).toMatchObject({ dueAt: at(15) }); // a future one stands
    const held = due({ ...read!, checkedAt: at(-70), nextCheckAt: at(100) }, "idle");
    expect(held).toMatchObject({ overdue: true, holdExpired: true, dueAt: at(-10) }); // the 60-minute hold still applies
  });

  it("space_pane_checked keeps the standing check of the unchanged pane and records the changed one", async () => {
    const repository = new InMemoryNousPaneChecksRepository();
    await repository.record(owner, { paneId: finn.id, roomId: bruno.id, at: ago(10), verdict: { verdict: "WAITING_DATE", note: "visa", nextCheckAt: ago(-50) } });
    await repository.record(owner, { paneId: jack.id, roomId: bruno.id, at: ago(10), verdict: { verdict: "WAITING_DATE", note: "build", nextCheckAt: ago(-50) } });
    const changed: Record<string, string> = { [finn.id]: ago(30), [jack.id]: ago(2) };
    const tools = createNousTools({ paneWatch: createNousPaneWatch({ repository }), rooms: async () => [bruno], listPanes: async () => [finn, jack],
      paneChangedAt: async (_owner: string, paneId: string) => changed[paneId] ?? null } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:u1", callId: "toolu_u", traceId: "trace:u" };

    expect(await tools.execute("space_pane_checked", { room: "Bruno", pane: "Finn", verdict: "WAITING_DATE", note: "visa", nextCheckInMinutes: 50 }, ctx))
      .toMatchObject({ ok: true, display: "Unchanged Finn in Bruno: WAITING_DATE stands" });
    await tools.execute("space_pane_checked", { room: "Bruno", pane: "Jack", verdict: "WAITING_DATE", note: "build retried", nextCheckInMinutes: 30 }, ctx);
    const checks = new Map((await repository.list(owner)).map((row) => [row.paneId, row]));
    expect(checks.get(finn.id)).toMatchObject({ note: "visa" });
    expect(Date.now() - Date.parse(checks.get(finn.id)!.checkedAt)).toBeGreaterThan(9 * 60_000);
    expect(checks.get(jack.id)).toMatchObject({ note: "build retried" });
  });
});
