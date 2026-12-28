import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { MOBILE_ROUTE_SCOPES } from "@space/contracts";
import { nousTurnCard } from "../src/nous/capabilities.js";
import { renderNousWorldSections } from "../src/nous/digest.js";
import { NOUS_CLOUD_OPERATOR_TOOLS } from "../src/nous/nous-cloud-operator.js";
import { schemas } from "../src/nous/tool-definitions.js";
import type { NousToolContext } from "../src/nous/tool-deps.js";
import { lessonChanges } from "../src/nous/rsi/changes.js";
import { renderRsiReview } from "../src/nous/rsi/review.js";
import { registerUserSkillRoutes, renderSkill, userSkillHandlers } from "../src/nous/user-skills.js";

// Plan clipboard:lIJvTm_bz0ck step Δ5: Nous keeps how a task worked as a skill note, and a turn about it gets it back whole.
const owner = "user:operator";
const ctx = { owner } as NousToolContext;

describe("Nous user skills", () => {
  it("saves a skill as a skills-<name> note in SKILL.md form, and the same name replaces it", async () => {
    const notes = new Map<string, string>();
    const handlers = userSkillHandlers({
      setNote: async (_owner, key, text) => { if (text === null) notes.delete(key); else notes.set(key, text); },
      listNotes: async () => [...notes].map(([key, text]) => ({ key, text, updatedAt: "2026-12-01T00:00:00.000Z" }))
    });
    const args = schemas.space_skill_save.parse({ name: "book-a-table", description: "the operator asks to book a restaurant table", steps: ["space_web_read the restaurant page", " space_mail_compose  the booking "] });
    expect(await handlers.space_skill_save(args, ctx)).toMatchObject({ ok: true, display: "Learned the skill book-a-table" });
    expect(notes.get("skills-book-a-table")).toBe(["---", "name: book-a-table", "description: the operator asks to book a restaurant table", "---",
      "Your skill, saved after it worked: when the operator asks to book a restaurant table, follow these steps (adapt them; save the skill again if they change).",
      "1. space_web_read the restaurant page", "2. space_mail_compose the booking"].join("\n"));
    expect(await handlers.space_skill_save({ ...args, steps: ["call first"] }, ctx)).toMatchObject({ display: "Updated the skill book-a-table" });
    expect(notes.get("skills-book-a-table")).toContain("1. call first");
    expect(schemas.space_skill_save.safeParse({ ...args, name: "Book a table" }).success).toBe(false);
    expect(schemas.space_skill_save.safeParse({ ...args, steps: [] }).success).toBe(false);
    expect(NOUS_CLOUD_OPERATOR_TOOLS.has("space_skill_save")).toBe(true);
    // Δ6: the phone shows what Nous learned as a card on its answer.
    expect(nousTurnCard("space_skill_save", args, { ok: true, display: "Learned the skill book-a-table", result: "" })).toEqual({ kind: "result", tool: "space_skill_save", title: "Learned the skill book-a-table", skill: "book-a-table" });
  });

  it("brings the skill about a turn's words whole into Your notes before unrelated notes", () => {
    const skill = { key: "skills-book-a-table", text: "---\nname: book-a-table\ndescription: book a restaurant table\n---\n1. space_web_read the restaurant page", updatedAt: "2026-11-01T00:00:00.000Z" };
    const other = { key: "garden-watering", text: "Water the garden plants every evening in summer.", updatedAt: "2026-12-01T00:00:00.000Z" };
    const sections = renderNousWorldSections({ rooms: [], notifications: [], plans: [], tasks: [], trains: "", decisions: [], notes: [other, skill], now: "2026-12-01T00:00:00.000Z",
      query: "Please book a table at the restaurant for Friday", notesMatchedOnly: true });
    const notes = sections.find((part) => part.name === "Your notes")!.text;
    expect(notes).toContain("### skills-book-a-table\n---\nname: book-a-table");
    expect(notes).not.toContain("### garden-watering");
  });
  it("lets the phone delete a skill (Δ6), and only a skill note", async () => {
    const calls: Array<[string, string, null]> = [];
    const app = Fastify();
    registerUserSkillRoutes(app, { routeOptions: {}, owner: async () => owner, setNote: async (...args) => { calls.push(args); }, listNotes: async () => [] });
    expect((await app.inject({ method: "DELETE", url: "/api/nous/skills/book-a-table" })).statusCode).toBe(204);
    expect((await app.inject({ method: "DELETE", url: "/api/nous/skills/..%2Fplan-map" })).statusCode).toBeGreaterThanOrEqual(400);
    expect(calls).toEqual([[owner, "skills-book-a-table", null]]);
    expect(MOBILE_ROUTE_SCOPES["DELETE /api/nous/skills/:name"]).toEqual({ scope: "act" });
    await app.close();
  });

  it("lists the user's skills and saved messages newest first, never Nous's own state (Η1)", async () => {
    const note = (key: string, day: string) => ({ key, text: key, updatedAt: `2026-12-${day}T00:00:00.000Z` });
    const app = Fastify();
    registerUserSkillRoutes(app, { routeOptions: {}, owner: async () => owner, setNote: async () => undefined, listNotes: async (id) => id === owner
      ? [note("skills-book-a-table", "01"), note("token-state:x", "02"), note("lessons-1031-a", "03"), note("skillset-notes", "04"), note("operator-message-0a", "05")] : [] });
    const { entries } = (await app.inject({ method: "GET", url: "/api/nous/memory" })).json();
    expect(entries.map((entry: { key: string }) => entry.key)).toEqual(["operator-message-0a", "skills-book-a-table"]);
    expect(MOBILE_ROUTE_SCOPES["GET /api/nous/memory"]).toEqual({ scope: "read" });
    await app.close();
  });

  it("measures each skill by the tools its steps name, and the review asks to correct one they failed more after (Δ7)", () => {
    const at = "2026-11-20T00:00:00.000Z";
    const skill = { key: "skills-book-a-table", text: renderSkill({ name: "book-a-table", description: "book a table", steps: ["space_web_read the page", "space_mail_compose the booking"] }), updatedAt: at };
    expect(lessonChanges([skill, { key: "skillset-notes", text: "space_web_read", updatedAt: at }])).toEqual([
      { kind: "LESSON", ref: `skills-book-a-table@${at}`, cause: "skills-book-a-table", metric: "tool:space_web_read,tool:space_mail_compose", deployedAt: at }]);
    const lines = renderRsiReview({ now: Date.parse("2026-12-01T00:00:00.000Z"), notes: [skill], stats: [], changes: [{ ownerUserId: owner, kind: "LESSON", ref: `skills-book-a-table@${at}`,
      cause: "skills-book-a-table", metric: "tool:space_web_read", deployedAt: at, before: { count: 2, turns: 300 }, after: { count: 12, turns: 300 }, verdict: "WORSE", measuredAt: "2026-11-30T00:00:00.000Z" }] }).join("\n");
    expect(lines).toContain("- Skills whose tools failed more after them: skills-book-a-table (tool:space_web_read: 2 in 300 turns before, 12 in 300 after). Read each, find the step that fails and save it corrected (space_skill_save, same name), or delete it.");
    expect(lines).not.toContain("Lessons whose tool failed more");
    expect(lines).not.toContain("Lessons no turn recalled");
  });
});
