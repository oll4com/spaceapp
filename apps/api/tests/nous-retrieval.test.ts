import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fitPrompt, fitWhole, historyLines, nameList, NOUS_RETRIEVED_NAMES_CHARS, promptSection, rankByWords, references, relevantHistory, relevantParts, retrievedSectionChars } from "../src/nous/retrieval.js";
import { renderOperatorFacts } from "../src/nous/operator-facts.js";
import { renderSharedMemory } from "../src/nous/shared-memory.js";
import { planMapParts, PLAN_MAP_ROWS } from "../src/nous/plan-map.js";

describe("Nous retrieval (operator 31/10 16:25 BKK: relevance instead of the newest N)", () => {
  const docs = [
    { id: "a", text: "Η Hetzner έστειλε το τιμολόγιο του server" },
    { id: "b", text: "The server at Hetzner in Greece is ordered" },
    { id: "c", text: "The plan map holds the server list" },
    { id: "d", text: "Nothing about it" }
  ];
  it("ranks every entry sharing the query's words, accent-folded, rare words first, and leaves the rest out", () => {
    const ranked = rankByWords(docs, (doc) => doc.text, "Τι έγινε με το τιμολόγιο της hetzner;").map(({ doc }) => doc.id);
    expect(ranked).toEqual(["a", "b"]);
    expect(rankByWords(docs, (doc) => doc.text, "και να με")).toEqual([]);
    // No count: forty entries that match equally all come.
    expect(rankByWords(Array.from({ length: 40 }, (_, index) => `rule ${index} about Hetzner`), (doc) => doc, "hetzner")).toHaveLength(40);
  });

  it("keeps entries whole as far as the context allows and names the rest", () => {
    const items = ["x".repeat(30), "y".repeat(30), "z".repeat(30)].map((whole, index) => ({ whole, name: `n${index}` }));
    expect(fitWhole(items, "read them", 70)).toEqual(["x".repeat(30), "y".repeat(30), "- 1 more match (read them): n2"]);
    // The first entry always comes whole, however long.
    expect(fitWhole(items, "read them", 10)).toEqual(["x".repeat(30), "- 2 more matches (read them): n1; n2"]);
  });

  it("names the rest within its own budget (1/11: 610 memory matches made one 77,000-character line)", () => {
    const names = Array.from({ length: 600 }, (_, index) => `[space_memory:${index}] "a remembered entry"`);
    const line = nameList(names);
    expect(line.length).toBeLessThanOrEqual(NOUS_RETRIEVED_NAMES_CHARS + 20);
    expect(line).toMatch(/; and \d+ more$/);
    expect(nameList(["a", "b"])).toBe("a; b");
  });
});

describe("A turn's prompt within its budget (stable 1/11 05:45-07:33 UTC: 34 operator turns failed \"Invalid prompt.\")", () => {
  it("leaves the lowest-ranked parts out whole, the largest first within a rank, names each with its tool, and keeps the order", () => {
    const parts = [
      { name: "Conversation so far", text: "c".repeat(300), rank: 8 },
      { name: "Release trains", text: "t".repeat(100), rank: 3 },
      { name: "Open tasks", text: "k".repeat(400), rank: 5, readWith: "space_tasks" },
      { name: "Plan activity", text: "a".repeat(200), rank: 4 },
      { name: "Operator messages", text: "m".repeat(300), rank: null }
    ];
    const { text, left } = fitPrompt(parts, 1_200);
    // Open tasks leaving frees room, so the smaller Release trains and Plan activity that left before it come back.
    expect(left.map((part) => part.name)).toEqual(["Open tasks"]);
    expect(text.length).toBeLessThanOrEqual(1_200);
    expect(text.indexOf("c".repeat(300))).toBeLessThan(text.indexOf("m".repeat(300)));
    expect(text).toContain("- Open tasks (400 characters): space_tasks");
    expect(text).toContain("t".repeat(100));
    expect(text).not.toContain("- Release trains");
    // Everything fits: nothing left out, no note.
    expect(fitPrompt(parts, 10_000)).toEqual({ text: parts.map((part) => part.text).join("\n\n"), left: [] });
  });

  it("keeps the parts that never leave whole past the budget, and cuts the largest only past the technical bound, saying so", () => {
    const keep = [{ name: "Operator messages", text: "m".repeat(500), rank: null }, { name: "Standing orders", text: "s".repeat(2_000), rank: null }];
    expect(fitPrompt(keep, 1_000, 5_000).text).toBe(`${"m".repeat(500)}\n\n${"s".repeat(2_000)}`);
    const cut = fitPrompt(keep, 1_000, 1_500).text;
    expect(cut.length).toBeLessThanOrEqual(1_500);
    expect(cut.startsWith("m".repeat(500))).toBe(true);
    expect(cut).toContain("more characters of Standing orders past the prompt's technical bound of 1,500]");
  });

  it("reads one named section whole, or names the sections there are", () => {
    const parts = [{ name: "Open tasks", text: "## Open tasks\n- one", rank: 5 }, { name: "Your notes", text: "## Your notes", rank: 6 }];
    expect(promptSection(parts, "open TASKS")).toBe("## Open tasks\n- one");
    expect(promptSection(parts, "trains")).toBe("No section of the world is named \"trains\". Its sections now: Open tasks; Your notes.");
  });

  it("reads the Score levers the prompt names (service.ts \"## Score levers now\"), a section of their own", async () => {
    const { renderNousWorldSections } = await import("../src/nous/digest.js");
    const { nousScoreLeversText } = await import("../src/nous/score.js");
    const levers = nousScoreLeversText([{ id: null, label: "Idle pane Bob", points: -5, perDay: -5, action: "save it and close it" }]);
    const parts = renderNousWorldSections({ rooms: [], notifications: [], plans: [], tasks: [], trains: "", decisions: [], notes: [], now: "2026-12-21T01:00:00.000Z",
      utilization: "Load: 40 % in use", scoreLevers: levers } as never);
    expect(parts.slice(0, 2).map((part) => part.name)).toEqual(["The world now", "Score levers now"]);
    for (const asked of ["## Score levers now", "Score levers now"]) expect(promptSection(parts, asked)).toContain("Idle pane Bob");
    expect(promptSection(parts, "Score levers now")).not.toContain("Load: 40 %");
  });

  it("says Standing orders and your lanes are turn-prompt parts, never world sections (step log 20/12: 53 of 105 misses)", () => {
    const parts = [{ name: "## Open tasks", text: "## Open tasks\n- one", rank: 5 }];
    for (const asked of ["Standing orders", "## Your lanes", "Standing orders section", "Goal turn", "Daily self-review"]) {
      expect(promptSection(parts, asked)).toContain("is never a section of the world: when a turn has it, it comes in that turn's prompt");
      expect(promptSection(parts, asked)).toContain("The world's sections now: ## Open tasks.");
    }
  });

  it("names the closest sections by their words on a miss (step log 20/12: \"Open decisions\", \"Panes to save and close\")", () => {
    const parts = [{ name: "## Your decisions waiting for the operator", text: "## Your decisions waiting for the operator\n- d", rank: 9 },
      { name: "## Rooms and panes", text: "## Rooms and panes\n- Bob\n## Panes not checked\n- Eva", rank: 5 }];
    expect(promptSection(parts, "Open decisions")).toContain("Closest by its words (ask for one by its name): ## Your decisions waiting for the operator.");
    expect(promptSection(parts, "Panes to save and close")).toContain("Closest by its words (ask for one by its name): ## Rooms and panes; ## Panes not checked.");
    expect(promptSection(parts, "trains")).toBe("No section of the world is named \"trains\". Its sections now: ## Your decisions waiting for the operator; ## Rooms and panes.");
    // A shared word ties a world section with a turn-prompt part ("your lanes"): the world's section wins.
    const load = [{ name: "## Lanes load", text: "## Lanes load\n- 3 busy", rank: 5 }];
    expect(promptSection(load, "lanes busy")).toBe("No section of the world is named \"lanes busy\". Closest by its words (ask for one by its name): ## Lanes load. Its sections now: ## Lanes load.");
  });

  it("names Standing orders and your lanes in the prompt as its own parts, never as world sections (service.ts)", () => {
    const service = readFileSync(new URL("../src/nous/service.ts", import.meta.url), "utf8");
    expect(service).not.toContain('the \\"Standing orders\\" section above');
    expect(service).toContain('the \\"Standing orders\\" part of this prompt above (space_world does not have it; ');
    expect(service).toContain('"# Your lanes (in this prompt only, space_world does not have it; ');
    expect(service).not.toMatch(/section above/);
  });

  it("keeps a found heading's ### subsections and stops at the next ## heading", () => {
    const parts = [{ name: "The world now", text: "# The world now\nLoad\n## Score levers now\n### Shared moves\n- m1\n- lever\n## Plans\n- p", rank: null }];
    expect(promptSection(parts, "score levers")).toBe("## Score levers now\n### Shared moves\n- m1\n- lever");
  });

  // The host runners' own tests (scripts/tests/space-*-nous-turn.test.mjs) check the same bound: they are not in the public tree.
  it("is the bound the worker checks", () => {
    expect(readFileSync(new URL("../../worker/src/nous-turn.ts", import.meta.url), "utf8")).toContain("const MAX_PROMPT_CHARS = NOUS_PROMPT_MAX_CHARS;");
  });
});

describe("relevance for turns that do not answer the operator (token study 1/11)", () => {
  it("keeps a list's relevant entries and counts the rest, leaves a list with none, keeps other parts; no words, every part stays", () => {
    const parts = [{ name: "Head", text: "Tokens", rank: null }, { name: "Rooms", text: "## Rooms\n- Andy working", rank: 9 },
      { name: "Tasks", text: "## Open tasks\n- [task:a] Check the Hetzner backup\n- [task:b] Renew a certificate\n- [task:c] Post on X", rank: 5, readWith: "space_tasks", entries: true },
      { name: "Goals", text: "## Goals\n### Grow downloads\nStars and installs", rank: 8, entries: true }];
    const relevant = relevantParts(parts, "Andy finished the Hetzner backup");
    expect(relevant[1]).toBe(parts[1]);
    expect(relevant[2]!.text).toBe("## Open tasks\n- [task:a] Check the Hetzner backup\n- 2 other entries not about this turn: space_tasks");
    expect(relevant[3]!.rank).toBe(-1);
    expect(relevantParts(parts, "")).toEqual(parts);
    const fitted = fitPrompt(relevant);
    expect(fitted.text).toContain("- [task:a] Check the Hetzner backup");
    expect(fitted.left.map((part) => part.name)).toEqual(["Goals"]);
    expect(fitted.text).toContain("- Goals (");
  });

  it("keeps a parked plan with its condition lines when an inbox turn's list is about it (token audit 22/11: an inbox turn's parked plans are a list)", () => {
    const parked = { name: "Parked plans", rank: 6, entries: true, text: "## Parked plans (why each is parked)\n- [clipboard:aaaaaaaaaaaa] \"Hetzner backup\" closed at 90% · 0/1 met\n"
      + "  - c1 OPEN DATE: Andy re-checks the Hetzner backup (on 2026-11-24 09:00)\n- [clipboard:bbbbbbbbbbbb] \"Sell the car\" closed at 40% · 0/1 met\n  - c1 OPEN THIRD_PARTY: A buyer answers" };
    expect(relevantParts([parked], "Andy finished the Hetzner backup")[0]!.text).toBe("## Parked plans (why each is parked)\n- [clipboard:aaaaaaaaaaaa] \"Hetzner backup\" closed at 90% · 0/1 met\n"
      + "  - c1 OPEN DATE: Andy re-checks the Hetzner backup (on 2026-11-24 09:00)\n- 1 other entry not about this turn: space_world {\"section\": \"Parked plans\"}");
  });

  it("gives the dialogue's message the turn works on first, then the matching ones in time order, and counts the rest", () => {
    const message = (id: string, kind: "OPERATOR" | "INBOX" | "ANSWER", content: string) => ({ id, ownerUserId: "u", turnId: null, kind, status: "DONE", content, meta: {}, createdAt: `2026-11-01T0${id}:00:00.000Z` }) as never;
    const messages = [message("1", "OPERATOR", "Back up Hetzner on Andy"), message("2", "INBOX", "Leo charts refreshed"), message("3", "ANSWER", "Hetzner backup started on Andy"),
      message("4", "INBOX", "Andy finished the Hetzner backup")];
    const text = relevantHistory(messages, "Andy finished the Hetzner backup", "4");
    expect(text.split("\n\n").slice(0, 3)).toEqual(["Operator: Back up Hetzner on Andy", "Nous: Hetzner backup started on Andy", "Inbox (room monitor and notifications, not the operator):\nAndy finished the Hetzner backup"]);
    expect(text).toContain("- 1 other message of the dialogue");
    expect(historyLines(messages)).toHaveLength(4);
  });

  // Guard (plan clipboard:TSRt6U3FDZof step 11a): a background turn's 90,000 budget shrinks each retrieved section alike, the rest named with its tool.
  it("bounds a background or operator turn's retrieved sections at 12,000 characters, an inbox turn's at 20,000, and names the rest", () => {
    const message = (index: number) => ({ id: `m${index}`, ownerUserId: "u", turnId: null, kind: "ANSWER", status: "DONE", content: `Andy backup ${index} ${"x".repeat(990)}`, meta: {}, createdAt: "2026-12-17T00:00:00.000Z" }) as never;
    const messages = Array.from({ length: 40 }, (_, index) => message(index));
    const history = (reason: string) => relevantHistory(messages, "Andy backup", undefined, retrievedSectionChars(reason));
    expect(history("DECISION").length).toBeLessThan(13_500);
    expect(history("DECISION")).toContain("past 12,000 characters): space_conversation");
    expect(history("INBOX")).toContain("past 20,000 characters): space_conversation");
    expect(history("OPERATOR").length).toBeLessThan(13_500);
    const facts = Array.from({ length: 40 }, (_, index) => ({ id: `space_memory:f${index}`, date: "2026-12-17", title: `Andy backup rule ${index}`, body: "y".repeat(990) })) as never;
    expect(renderOperatorFacts(facts, "Andy backup", retrievedSectionChars("STANDING")).length).toBeLessThan(15_000);
    expect(renderOperatorFacts(facts, "Andy backup", retrievedSectionChars("STANDING"))).toMatch(/more matches \(space_memory_recall reads them\)/);
    const shared = Array.from({ length: 40 }, (_, index) => ({ id: `s${index}`, title: `mail backup ${index}`, body: "classify a mail by the sentence that asks for something. ".repeat(18), tags: [], status: "ACTIVE", deleted: false, seedKey: null })) as never;
    expect(renderSharedMemory(shared, "mail backup", retrievedSectionChars("GOAL")).length).toBeLessThan(15_000);
    expect(renderSharedMemory(shared, "mail backup", retrievedSectionChars("GOAL"))).toContain("space_shared_memory_read {offset} pages every entry");
  });

  // Guard (A/B 18/12: at 90k the turn's own batch left the prompt, 207 of 219 unseen items unhandled): every message of the batch stays, past the bound too.
  it("keeps every message of the turn's inbox batch past the section's bound", () => {
    const message = (id: string, content: string) => ({ id, ownerUserId: "u", turnId: null, kind: "INBOX", status: "DONE", content, meta: {}, createdAt: `2026-12-18T0${id}:00:00.000Z` }) as never;
    const messages = [message("1", `idle Finn ${"x".repeat(15_000)}`), message("2", `idle Leo ${"y".repeat(15_000)}`)];
    const text = relevantHistory(messages, "nothing alike", ["1", "2"], retrievedSectionChars("INBOX"));
    expect(text).toContain("idle Finn");
    expect(text).toContain("idle Leo");
    expect(relevantHistory(messages, "nothing alike", "2", retrievedSectionChars("INBOX"))).not.toContain("idle Finn");
  });

  it("keeps an earlier inbox line only when it shares a record id or ticket with the turn's text (round 2, 1/11: handled lines filled 20,000 characters)", () => {
    const message = (id: string, kind: "OPERATOR" | "INBOX" | "ANSWER", content: string) => ({ id, ownerUserId: "u", turnId: null, kind, status: "DONE", content, meta: {}, createdAt: `2026-11-01T0${id}:00:00.000Z` }) as never;
    const messages = [message("1", "OPERATOR", "Ship the Hetzner backup"), message("2", "INBOX", "Inbox (room monitor): Andy (pane:andy00001) started the Hetzner backup"),
      message("3", "INBOX", "Inbox (room monitor): Leo (pane:leo000001) finished the Hetzner charts"), message("4", "ANSWER", "Hetzner backup runs on Andy"),
      message("5", "INBOX", "Inbox (room monitor): Andy (pane:andy00001) finished the Hetzner backup; ticket q-20261101-120000-ab12 DEPLOYED")];
    const text = relevantHistory(messages, messages[4]!.content, "5");
    expect(text).toContain("started the Hetzner backup");
    expect(text).not.toContain("Hetzner charts");
    expect(text).toContain("- 1 other message of the dialogue");
    expect(references("pane:andy00001 and q-20261101-120000-ab12, not a:b")).toEqual(["pane:andy00001", "q-20261101-120000-ab12"]);
  });

  it("splits the plan map into its picture and its rows, which a relevance turn keeps by the turn's words", () => {
    const text = `## Plan map (the one picture)\nServer-wide holds: none\nUnblock first: nothing\n2 other plans wait on nothing recorded.\n${PLAN_MAP_ROWS}\n- [clipboard:aaaaaaaaaaaa] Hetzner backup: waits on Andy\n- [clipboard:bbbbbbbbbbbb] Charts: due Monday`;
    const parts = planMapParts(text, 6);
    expect(parts.map((part) => part.name)).toEqual(["Plan map", "Plan map: the plans that wait, have a date or depend on another"]);
    expect(parts[0]!.text).toContain("wait on nothing recorded.");
    expect(parts[1]).toMatchObject({ entries: true, rank: 6, text: expect.stringMatching(new RegExp(`^${PLAN_MAP_ROWS.replace(/[()]/g, "\\$&")}\n- `)) });
    const kept = relevantParts(parts, "Andy finished the Hetzner backup");
    expect(kept[1]!.text).toBe(`${PLAN_MAP_ROWS}\n- [clipboard:aaaaaaaaaaaa] Hetzner backup: waits on Andy\n- 1 other entry not about this turn: space_world {"section": "Plan map"} reads every row`);
    expect(planMapParts("## Plan map\nnothing open", 6)).toEqual([{ name: "Plan map", text: "## Plan map\nnothing open", rank: 6 }]);
  });
});

describe("Names in either script (correction nous_msg:fc7a3f15, 14/12: a Greek surname missed it in a Latin mail address)", () => {
  it("finds a Latin-script or joined name from the Greek spelling, and the reverse, and keeps whole ids", () => {
    const docs = ["Στείλε το GTA και στο MariaKosta18@example.invalid ξεχωριστά", "Η κ. Ειρήνη Κώστα πήρε την παραγγελία", "nous_msg:fc7a3f1500264d508ea62f75 τίποτα"];
    expect(rankByWords(docs, (doc) => doc, "για την κωστα").map(({ doc }) => doc)).toEqual([docs[0], docs[1]]);
    expect(rankByWords(docs, (doc) => doc, "Eirini").map(({ doc }) => doc)).toEqual([docs[1]]);
    expect(rankByWords(docs, (doc) => doc, "fc7a3f1500264d508ea62f75").map(({ doc }) => doc)).toEqual([docs[2]]);
  });
});
