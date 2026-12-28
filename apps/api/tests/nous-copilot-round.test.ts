import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { copilotRoundFileStore, createCopilotRound } from "../src/nous/copilot-round.js";
import type { NousCopilotItem } from "../src/nous/tool-deps.js";
import { nousPace } from "../src/nous/turbo.js";
import { itemActed, type NousTurnAct } from "../src/nous/turn-items.js";

const at = Date.parse("2026-11-30T12:00:00Z"), hour = 3_600_000;
const item = (copilot: string, id: string, hoursOld: number) => ({ copilot, kind: "DRAFT", id, paneId: null, title: `title ${id}`, detail: "", createdAt: new Date(at - hoursOld * hour).toISOString() }) as NousCopilotItem;

it("lists a copilot once its open items sat 2 h, again only after another 2 h; Turbo each hour (operator 22/12)", async () => {
  const round = createCopilotRound(), items = [item("job", "j1", 2.5), item("job", "j2", 1), item("marketing", "m1", 0.5)];
  expect(await round("o", items, at)).toEqual([["copilot-round:job", expect.stringMatching(/^Copilot round: job has 2 open items, the oldest 3 h with no move: read its items \(space_copilot_items\).*DRAFT j1 "title j1"; DRAFT j2/), expect.any(Array)]]);
  expect(await round("o", items, at + hour)).toEqual([]);
  expect((await round("o", items, at + 1.6 * hour)).map(([key]) => key)).toEqual(["copilot-round:job", "copilot-round:marketing"]);
  // Turbo turned on: the next full hour lists again; turned off: the next 2 h crossing, none lost.
  expect((await round("o", items, at + 2.6 * hour, [], nousPace(true).copilotQuietHours)).map(([key]) => key)).toEqual(["copilot-round:job", "copilot-round:marketing"]);
  expect(await round("o", items, at + 2.7 * hour, [], nousPace(true).copilotQuietHours)).toEqual([]);
  expect((await round("o", items, at + 3.6 * hour)).map(([key]) => key)).toEqual(["copilot-round:job", "copilot-round:marketing"]);
  expect(await round("o", [], at + 9 * hour)).toEqual([]);
});

it("1/12 stable (MAIL re-listed at each API restart): a new round lists only a 4 h crossing of the last hour, then at the next crossing", async () => {
  const restarted = createCopilotRound(), items = [item("mail", "c1", 5)];
  expect(await restarted("o", items, at, [], 4)).toEqual([]);
  expect(await restarted("o", items, at + 2 * hour, [], 4)).toEqual([]);
  expect((await restarted("o", items, at + 3 * hour, [], 4)).map(([key]) => key)).toEqual(["copilot-round:mail"]);
  expect((await createCopilotRound()("o", [item("mail", "c1", 4.25)], at, [], 4)).map(([key]) => key)).toEqual(["copilot-round:mail"]);
});

it("1/12 stable (FREELANCE's account item, the operator's, listed to Nous 7 times a day): items only the operator moves are never listed", async () => {
  const round = createCopilotRound(), own = (copilot: string, kind: string) => ({ ...item(copilot, kind, 382), kind });
  expect(await round("o", [own("FREELANCE", "ACCOUNT"), own("MAIL", "CAMPAIGN"), own("DESIGN", "APPROVAL")], at + 2 * hour)).toEqual([]);
  expect(await round("o", [own("FREELANCE", "ACCOUNT"), own("MAIL", "REVIEW")], at + 2 * hour + 8 * hour)).toEqual([["copilot-round:MAIL", expect.stringContaining("1 open item"), expect.any(Array)]]);
});

it("11-14/12 stable (mcamp:S03YMG0vEEjH listed every 4 h for 68 h after Nous resolved its pause card): a paused Mail campaign moves by its own card, never the round", async () => {
  const round = createCopilotRound(), paused = { ...item("MAIL", "mcamp:S03YMG0vEEjH", 68.2), kind: "CAMPAIGN_PAUSED" };
  expect(await round("o", [paused], at)).toEqual([]);
  expect((await round("o", [paused, { ...item("MAIL", "mailrev:r1", 68.2), kind: "REVIEW" }], at + 4 * hour)).map(([, line]) => line)).toEqual([expect.stringMatching(/^Copilot round: MAIL has 1 open item.*REVIEW mailrev:r1/)]);
});

it("3-4/12 stable (MAIL re-listed within the restart hour by deploys minutes apart): with a store a restarted round lists each 4 h crossing once", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "copilot-round-")), "upgrades"), store = copilotRoundFileStore(dir), items = [item("MAIL", "c1", 44.2)];
  expect((await createCopilotRound(store)("o", items, at, [], 4)).map(([key]) => key)).toEqual(["copilot-round:MAIL"]);
  expect(JSON.parse(readFileSync(join(dir, "copilot-round.json"), "utf8"))).toEqual({ "o/MAIL": 44 });
  for (const minutes of [9, 21, 30]) expect(await createCopilotRound(store)("o", items, at + minutes * 60_000, [], 4)).toEqual([]);
  expect((await createCopilotRound(store)("o", items, at + 4 * hour, [], 4)).map(([key]) => key)).toEqual(["copilot-round:MAIL"]);
  const unreadable = createCopilotRound({ read: async () => { throw new Error("EACCES"); }, write: async () => { throw new Error("EACCES"); } });
  expect((await unreadable("o", items, at, [], 4)).map(([key]) => key)).toEqual(["copilot-round:MAIL"]);
});

it("step log 18/12 (MARKETING review mktpost:_nFkXOmEoLNB passed in words by 5 turns over 20 h): each open item rides the line as a held turn item", async () => {
  const review = { ...item("MARKETING", "mktpost:p1", 4.2), kind: "REVIEW" }, question = { ...item("MARKETING", "mktq:q1", 4.2), kind: "QUESTION" };
  const [[, , items]] = await createCopilotRound()("o", [review, question], at);
  expect(items).toEqual([expect.objectContaining({ key: "review:mktpost:p1", kind: "REVIEW", review: "mktpost:p1" }),
    expect.objectContaining({ key: "copilot:mktq:q1", kind: "QUESTION", refs: ["mktq:q1"] })]);
  const act = (name: string, args: Record<string, unknown>): NousTurnAct => ({ name, args, ok: true, subjects: [] });
  expect(itemActed(items[0]!, [act("space_copilot_items", { copilot: "MARKETING" })])).toBe(false);
  expect(itemActed(items[0]!, [act("space_ask_operator", { action: { itemId: "mktpost:p1", decision: "reject" } })])).toBe(true);
  expect(itemActed(items[1]!, [act("space_copilot_brief", { pane: "Kate", text: "about mktq:q1: ..." })])).toBe(true);
});

it("step log 20/12 (mailrev:mSeT9rVqEf-B already open in nous_decision:60f234c5): an open COPILOT decision keeps its item out of copilot-round", async () => {
  const open = [
    { ...item("MAIL", "mailrev:asked", 20.2), kind: "REVIEW" },
    { ...item("MAIL", "mailrev:fresh", 4.2), kind: "REVIEW" }
  ];
  const decision = { action: { type: "COPILOT" as const, copilot: "MAIL" as const, item: "REVIEW" as const, itemId: "mailrev:asked", paneId: "pane:m1", decision: "approve" } };
  expect(await createCopilotRound()("o", [open[0]!], at, [decision])).toEqual([]);
  const [[key, line, turnItems]] = await createCopilotRound()("o", open, at, [decision]);
  expect(key).toBe("copilot-round:MAIL");
  expect(line).toContain("mailrev:fresh");
  expect(line).not.toContain("mailrev:asked");
  expect(turnItems.map((entry) => entry.key)).toEqual(["review:mailrev:fresh"]);
});
