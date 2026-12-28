import { describe, expect, it, vi } from "vitest";
import { NOUS_BACKGROUND_PROMPT_CHARS, NOUS_PROMPT_MAX_CHARS } from "@space/contracts";
import { InMemoryNousRepository } from "@space/db";
import { fitPrompt, worldParts } from "../src/nous/prompt-budget.js";
import { NOUS_RETRIEVED_SECTION_CHARS, promptBudgetFor, retrievedSectionChars } from "../src/nous/retrieval.js";
import { createNousService, type NousRunner } from "../src/nous/service.js";

const owner = "user:operator";
const lines = (prefix: string, count: number, width = 80) => Array.from({ length: count }, (_, index) => `${prefix} ${index} ${"x".repeat(width)}`).join("\n");

describe("Nous turn prompt budget (operator 1/11 14:53 BKK: stable 1/11 09:33-10:00 UTC, 59 operator turns failed \"Invalid prompt.\" past the worker's 400,000)", () => {
  it("joins the parts unchanged under the bound", () => {
    const parts = [{ name: "a", text: "A\nA2", rank: 2 }, { name: "b", text: "", rank: 1 }, { name: "c", text: "C", rank: 3 }];
    expect(fitPrompt(parts, 100)).toEqual({ text: "A\nA2\n\nC", cuts: [] });
  });

  it("cuts the lowest rank first, at a line boundary, and names the rest with how to read it", () => {
    const parts = [{ name: "the turn", text: "Answer now.", rank: 100 }, { name: "the notes", text: lines("note", 50), rank: 20, readHow: "space_notes {key} reads one" },
      { name: "the memory", text: lines("mem", 50), rank: 10, readHow: "space_memory_recall reads it" }];
    const fitted = fitPrompt(parts, 3_000);
    expect(fitted.text.length).toBeLessThanOrEqual(3_000);
    expect(fitted.cuts.map((cut) => cut.name)).toEqual(["the memory", "the notes"]);
    // The memory went first (down to its note alone), then the notes lost only what was still over.
    expect(fitted.text).toMatch(/^Answer now\.\n\nnote 0 x+\n(?:note \d+ x+\n)+… \(the notes: [\d,]+ characters left out of this turn to fit the model's context; space_notes \{key\} reads one\)\n\n… \(the memory: 4,[\d]{3} characters left out of this turn to fit the model's context; space_memory_recall reads it\)$/);
    // Whole lines only: every kept note line keeps its 80 characters.
    expect(fitted.text.match(/^note \d+ (x+)$/gm)!.every((line) => line.endsWith("x".repeat(80)))).toBe(true);
  });

  it("a head cut keeps the heading and the newest lines; a part no longer than its note is left alone", () => {
    const history = `# Conversation so far\n${lines("Operator:", 40)}`;
    const fitted = fitPrompt([{ name: "the conversation's oldest part", text: history, rank: 40, cut: "head", readHow: "the dock keeps it" }, { name: "tiny", text: "T", rank: 1 }], 1_200);
    expect(fitted.text.length).toBeLessThanOrEqual(1_200);
    expect(fitted.text).toMatch(/^# Conversation so far\n… \(the conversation's oldest part: [\d,]+ characters left out[^\n]*the dock keeps it\)\nOperator: \d+ x+\n(?:Operator: \d+ x+\n)*Operator: 39 x+\n\nT$/);
    expect(fitted.cuts).toEqual([{ name: "the conversation's oldest part", whole: history.length, kept: expect.any(Number) }]);
  });

  it("splits the world at its sections: the notes go first, then the sections from the tail, the head last", () => {
    const parts = worldParts("Tokens: ok\n\n# The world now\n## Goals\n- g\n## Rooms and panes\n### Alex\n- Andy\n## Your notes\n### plan-map\ntext\n## Your cards\n- c", { notes: 20, tail: 50 });
    expect(parts.map((part) => [part.name, part.rank])).toEqual([["the world's head", 54], ["## Goals", 53], ["## Rooms and panes", 52], ["## Your notes", 20], ["## Your cards", 50]]);
    expect(parts[3]!.readHow).toContain("space_notes");
    expect(parts[1]!.readHow).toContain("space_world reads the whole world");
    expect(parts.map((part) => part.text).join("\n")).toBe("Tokens: ok\n\n# The world now\n## Goals\n- g\n## Rooms and panes\n### Alex\n- Andy\n## Your notes\n### plan-map\ntext\n## Your cards\n- c");
  });

  it("a turn whose world and conversation pass the bound still runs, within it, with the operator's message, the turn's orders and the world's head whole", async () => {
    const repository = new InMemoryNousRepository();
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const world = ["Tokens: ok", "# The world now (2026-11-01)", "## Goals\n- [nous_goal:1] «θελω να αναβαθμιζεσαι καθε μέρα» ACTIVE", "## Operator requests waiting\n- [nous_msg:1] «promote» 3 h, Bruno/Max working",
      `## Rooms and panes\n### Alex\n${lines("- Andy · CLI", 20)}`, `## Waiting for the operator now (open notifications, newest first)\n${lines("- [notif]", 400)}`,
      `## Your notes\n### plan-map\n${lines("plan", 2_000)}`].join("\n\n");
    const service = createNousService({
      repository, runner: async (input) => { requests.push(input); return { text: "Έγινε.", isError: false }; }, tools: { execute: vi.fn(async () => ({ ok: true, display: "did", result: "r" })) },
      world: async () => ({ text: world, overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }), saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => {}) } as never,
      executeAction: vi.fn(async () => "ok"), limits: { inboxDebounceMs: 10 }
    });
    for (let index = 0; index < 60; index += 1) await repository.addMessage({ ownerUserId: owner, turnId: null, kind: "ANSWER", status: "DONE", content: lines(`old answer ${index}`, 30) });
    await service.send(owner, "Στείλε το promote στον Max τώρα.", { person: true });
    await service.idle(owner);
    const prompt = requests[0]!.prompt;
    expect(world.length + NOUS_RETRIEVED_SECTION_CHARS).toBeGreaterThan(NOUS_PROMPT_MAX_CHARS);
    expect(prompt.length).toBeLessThanOrEqual(NOUS_PROMPT_MAX_CHARS);
    expect(prompt).toContain("Στείλε το promote στον Max τώρα.");
    expect(prompt).toContain("Answer every operator message listed");
    expect(prompt).toContain("## Goals\n- [nous_goal:1]");
    expect(prompt).toContain("## Operator requests waiting\n- [nous_msg:1]");
    expect(prompt).toContain("- Andy · CLI 19 ");
    expect(prompt).toMatch(/## Your notes\n### plan-map\nplan 0 x+\n[\s\S]*… \(## Your notes: [\d,]+ characters left out of this turn to fit the model's context; space_notes \{key\} reads one note whole, \{q\} searches them by words\)/);
    expect(prompt).toContain("old answer 59 29 ");
    expect(prompt).not.toContain("space_world reads the whole world");
    expect(requests[0]!.prompt.length).toBeLessThan(400_000);
  });

  // Guard (plan clipboard:TSRt6U3FDZof step 11a): operator 17/12 nous_msg:5d1f6715e8b94658967e2aa4, background turns 90k; operator turns 90k since 22/12 (plan clipboard:y53qIzTT8fWv step 10);
  // INBOX back to 150k after the 19/12 A/B (nous_msg:68b43fa175c747f09571ac11: left/turn 3.50 at 90k vs 1.19 at 150k), the other background turns stay 90k.
  it("fits a STANDING, GOAL, DECISION or operator turn in 90,000 characters and an INBOX turn in 150,000, naming what left with its tool", async () => {
    expect(NOUS_BACKGROUND_PROMPT_CHARS).toBe(90_000);
    expect(["STANDING", "GOAL", "DECISION", "LANE", "OPERATOR"].map(promptBudgetFor)).toEqual(Array(5).fill(90_000));
    expect(["INBOX", "HEARTBEAT", "REVIEW"].map(promptBudgetFor)).toEqual(Array(3).fill(NOUS_PROMPT_MAX_CHARS));
    expect([retrievedSectionChars("STANDING"), retrievedSectionChars("INBOX"), retrievedSectionChars("OPERATOR")]).toEqual([12_000, 20_000, 12_000]);
    const repository = new InMemoryNousRepository();
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const section = (name: string, rank: number | null, count: number) => ({ name, rank, text: `## ${name}\n${lines(`- ${name} Andy finished`, count)}` });
    const sections = [section("Tokens", null, 5), section("Waiting for the operator now", null, 1400), section("Rooms and panes", 9, 900), section("Open tasks", 5, 700)];
    const service = createNousService({
      repository, runner: async (input) => { requests.push(input); return { text: "Έγινε.", isError: false }; }, tools: { execute: vi.fn(async () => ({ ok: true, display: "did", result: "r" })) },
      world: async () => ({ text: sections.map((part) => part.text).join("\n\n"), sections, overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }), saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => {}) } as never,
      executeAction: vi.fn(async () => "ok"), limits: { inboxDebounceMs: 10 }
    });
    expect(sections.reduce((sum, part) => sum + part.text.length, 0)).toBeGreaterThan(NOUS_PROMPT_MAX_CHARS);
    await service.notice(owner, "monitor:a", "Room Main pane Andy: FINISHED");
    await vi.waitFor(() => expect(requests).toHaveLength(1), { timeout: 8_000 });
    await service.idle(owner);
    await service.send(owner, "Τι έκανε ο Andy;", { person: true });
    await service.idle(owner);
    const [inbox, operator] = requests.map((request) => request.prompt);
    expect(inbox!.length).toBeLessThanOrEqual(NOUS_PROMPT_MAX_CHARS);
    expect(inbox!.length).toBeGreaterThan(NOUS_BACKGROUND_PROMPT_CHARS);
    expect(inbox).toContain("# Left out of this prompt (not about this turn, or past the prompt's budget of 150,000 characters");
    expect(inbox).toMatch(/- Open tasks \(\d+ characters\): space_world \{"section": "Open tasks"\}/);
    expect(inbox).toMatch(/characters left out of this turn to fit the model's context; space_world \{"section": "[^"]+"\} reads it/);
    expect(operator!.length).toBeLessThanOrEqual(NOUS_BACKGROUND_PROMPT_CHARS);
    expect(operator).toContain("Τι έκανε ο Andy;");
  });
});

describe("Nous prompt keeps the turn's own inbox batch", () => {
  // Guard (A/B 18/12 13:19-13:47Z at 90k): the conversation part was cut before the world to its heading, so the batch's items went unseen.
  it("cuts the world, not the batch, when an INBOX turn is past its budget", async () => {
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const sections = [{ name: "The world now", rank: null, text: `## The world now\n${lines("- world row", 1200)}` }, { name: "Rooms and panes", rank: null, text: `## Rooms and panes\n${lines("- pane row", 700)}` }];
    const service = createNousService({
      repository: new InMemoryNousRepository(), runner: async (input) => { requests.push(input); return { text: "NOTHING_NEW", isError: false }; }, tools: { execute: vi.fn(async () => ({ ok: true, display: "did", result: "r" })) },
      world: async () => ({ text: sections.map((part) => part.text).join("\n\n"), sections, overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }), saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => {}) } as never,
      executeAction: vi.fn(async () => "ok"), limits: { inboxDebounceMs: 10 }
    });
    await service.notice(owner, "report:a", `Room Main pane Andy reported done: batch head\n${lines("- report row", 150)}\nbatch tail`);
    await vi.waitFor(() => expect(requests).toHaveLength(1), { timeout: 8_000 });
    await service.idle(owner);
    const prompt = requests[0]!.prompt;
    expect(prompt.length).toBeLessThanOrEqual(promptBudgetFor("INBOX"));
    expect(prompt).toContain("batch head");
    expect(prompt).toContain("batch tail");
    expect(prompt).toMatch(/The world now: [\d,]+ characters left out of this turn/);
  });

  // Guard (22/12): every waiting line in one turn was 57-103k of the 60k light prompt; the turn's orders and the oldest lines were cut.
  it("runs a long inbox in several turns, each line whole in exactly one, with the turn's orders", async () => {
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const service = createNousService({
      repository: new InMemoryNousRepository(), runner: async (input) => { requests.push(input); return { text: "NOTHING_NEW", isError: false }; }, tools: { execute: vi.fn(async () => ({ ok: true, display: "did", result: "r" })) },
      world: async () => ({ text: "# The world now", sections: [{ name: "The world now", rank: null, text: "# The world now" }], overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      lanes: { on: async () => new Set(["pane-steward"]) } as never,
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }), saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => {}) } as never,
      executeAction: vi.fn(async () => "ok"), limits: { inboxDebounceMs: 50 }
    });
    const marks = [1, 2, 3, 4, 5].map((index) => `batch-line-${index}-end`);
    for (const mark of marks) await service.notice(owner, mark, `${"x ".repeat(8_000)}${mark}`);
    await vi.waitFor(() => expect(requests).toHaveLength(3), { timeout: 8_000 });
    await service.idle(owner);
    // A turn's own batch follows "# Conversation so far"; an earlier batch is never repeated in it.
    expect(requests.map(({ prompt }) => marks.filter((mark) => prompt.includes(mark)))).toEqual([marks.slice(0, 2), marks.slice(2, 4), marks.slice(4)]);
    for (const { prompt } of requests) { expect(prompt.length).toBeLessThanOrEqual(60_000); expect(prompt).not.toMatch(/\(the turn: [\d,]+ characters left out/); }
  });

  // Guard (operator 22/12; 374 INBOX turns of 21/12): Tokens and "Operator's time" left whole while ~17,500 characters of Score levers stayed.
  it("cuts the cheapest Score levers first and never the operator's time, Tokens or the refused calls for them", async () => {
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const levers = Array.from({ length: 1_000 }, (_, index) => `- lever ${index} ${"x".repeat(80)}`).join("\n");
    const sections = [{ name: "Tokens", rank: null, text: `Tokens: head\n${lines("- pool", 20)}\n- pool tail` }, { name: "Operator's time", rank: null, text: "Operator's time: 09:00" },
      { name: "The world now", rank: null, text: `# The world now\n${lines("- world row", 600)}\nOperator allowances: all` }, { name: "Score levers now", rank: null, text: `## Score levers now\n${levers}` }];
    const service = createNousService({
      repository: new InMemoryNousRepository(), runner: async (input) => { requests.push(input); await service.callTool(owner, input.turnId, "space_resolve_notification", { notification: "notification:ask00001" }, `toolu_${requests.length}`); return { text: "NOTHING_NEW", isError: false }; }, tools: { execute: vi.fn(async () => ({ ok: false, refused: true, display: "The ask stays open", result: "Nothing closed." })) },
      world: async () => ({ text: sections.map((part) => part.text).join("\n\n"), sections, overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }), saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => {}) } as never,
      executeAction: vi.fn(async () => "ok"), limits: { inboxDebounceMs: 10 }
    });
    await service.notice(owner, "report:a", "Room Main pane Andy reported done");
    await vi.waitFor(() => expect(requests).toHaveLength(1), { timeout: 8_000 });
    await service.idle(owner);
    await service.notice(owner, "report:b", "Room Main pane Bob reported done");
    await vi.waitFor(() => expect(requests).toHaveLength(2), { timeout: 8_000 });
    await service.idle(owner);
    const prompt = requests[1]!.prompt;
    expect(prompt.length).toBeLessThanOrEqual(promptBudgetFor("INBOX"));
    for (const kept of ["Tokens: head", "- pool tail", "Operator's time: 09:00", "Operator allowances: all", "- lever 0 ", "→ The ask stays open"]) expect(prompt).toContain(kept);
    expect(prompt).not.toContain("- lever 999 ");
    expect(prompt).toMatch(/Score levers now: [\d,]+ characters left out of this turn to fit the model's context; space_world \{"section": "Score levers now"\} reads it/);
  });

  // Guard (A/B 18/12 14:24-15:31Z at 90k): the standing orders (rank 80) were cut before the world, 15 items unseen in 4 of 18 STANDING turns.
  it("cuts the world, not the standing orders, when a STANDING turn is past its budget", async () => {
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const sections = [{ name: "The world now", rank: null, text: `## The world now\n${lines("- world row", 700)}` }, { name: "Rooms and panes", rank: null, text: `## Rooms and panes\n${lines("- pane row", 400)}` }];
    const service = createNousService({
      repository: new InMemoryNousRepository(), runner: async (input) => { requests.push(input); return { text: "NOTHING_NEW", isError: false }; }, tools: { execute: vi.fn(async () => ({ ok: true, display: "did", result: "r" })) },
      world: async () => ({ text: sections.map((part) => part.text).join("\n\n"), sections, overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }), saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => {}) } as never,
      executeAction: vi.fn(async () => "ok"), limits: { inboxDebounceMs: 10 }
    });
    // Under STANDING_MIN_SHARE of the budget the list stays whole in one turn, whatever the world holds.
    expect(await service.standing(owner, "STANDING", `# Standing orders\n## Idle panes\n- orders head\n${lines("- idle pane", 200)}\n- orders tail`)).toBe("STARTED");
    await vi.waitFor(() => expect(requests).toHaveLength(1), { timeout: 8_000 });
    await service.idle(owner);
    const prompt = requests[0]!.prompt;
    expect(prompt.length).toBeLessThanOrEqual(NOUS_BACKGROUND_PROMPT_CHARS);
    expect(prompt).toContain("orders head");
    expect(prompt).toContain("orders tail");
    expect(prompt).toMatch(/The world now: [\d,]+ characters left out of this turn/);
    expect(requests).toHaveLength(1);
  });

  // Guard (plan clipboard:CHtRG1NBudx_ 0.2; 18/12 15:31Z the list went 33,641 → 15,348 characters, 11 items unseen): past its room the list is split, not cut.
  it("runs a standing list past its room in two turns, each item in exactly one, with the world's rules whole", async () => {
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const sections = [{ name: "Operator facts and rules", rank: null, text: `## Operator facts and rules\n${lines("- rule", 300)}` }, { name: "Rooms and panes", rank: null, text: `## Rooms and panes\n${lines("- pane row", 300)}` }];
    const service = createNousService({
      repository: new InMemoryNousRepository(), runner: async (input) => { requests.push(input); return { text: "Handled the panes.", isError: false }; }, tools: { execute: vi.fn(async () => ({ ok: true, display: "did", result: "r" })) },
      world: async () => ({ text: sections.map((part) => part.text).join("\n\n"), sections, overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }), saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => {}) } as never,
      executeAction: vi.fn(async () => "ok"), limits: { inboxDebounceMs: 10, retryMs: 10 }
    });
    const idle = Array.from({ length: 400 }, (_, index) => `- idle pane ${index} (pane:p${index}) ${"x".repeat(80)}`);
    const items = idle.map((line, index) => ({ key: `idle:pane:p${index}`, kind: "PANE", line }));
    expect(await service.standing(owner, "STANDING", `# Standing orders\n\n## Idle panes past 60 min\n${idle.join("\n")}`, { items: items as never })).toBe("STARTED");
    await vi.waitFor(() => expect(requests.length).toBeGreaterThanOrEqual(2), { timeout: 8_000 });
    await service.idle(owner);
    const [first, second] = requests.map((request) => request.prompt);
    for (const prompt of [first!, second!]) {
      expect(prompt.length).toBeLessThanOrEqual(NOUS_BACKGROUND_PROMPT_CHARS);
      expect(prompt).toContain("- rule 299");
      expect(prompt).toContain("- pane row 299");
      expect(prompt).toContain("## Idle panes past 60 min");
    }
    expect(first).toContain("the rest of this list comes in the next standing turn");
    expect(second).toContain("## Idle panes past 60 min (continued)");
    const shownIn = (index: number) => requests.filter((request) => request.prompt.includes(`(pane:p${index}) `)).length;
    expect(idle.map((_, index) => shownIn(index))).toEqual(idle.map(() => 1));
  });
});

describe("splitStanding", async () => {
  const { splitStanding } = await import("../src/nous/standing-split.js");
  it("leaves a list that fits, or one with no section, alone", () => {
    expect(splitStanding("# T\n## A\n- a", undefined, 100)).toBeNull();
    expect(splitStanding(`# T\n${"- a\n".repeat(50)}`, undefined, 20)).toBeNull();
  });
  it("splits at whole lines, repeats the title and the cut section's heading, and parts the items", () => {
    const pane = (index: number) => `- pane ${index} ${"x".repeat(41)}`;
    const text = `# Standing orders\n\n## Cards\n- card 1\n## Idle panes\n${pane(1)}\n${pane(2)}\n${pane(3)}`;
    const item = (line: string) => ({ key: line, kind: "PANE", line }) as never;
    const split = splitStanding(text, [item("- card 1"), item(pane(2)), item(pane(3))], 190)!;
    expect(split.head).toBe(`# Standing orders\n\n## Cards\n- card 1\n## Idle panes\n${pane(1)}\n… (the rest of this list comes in the next standing turn, right after this one)`);
    expect(split.head.length).toBeLessThanOrEqual(190);
    expect(split.rest).toBe(`# Standing orders\n\n## Idle panes (continued)\n${pane(2)}\n${pane(3)}`);
    expect(split.headItems.map((entry: { key: string }) => entry.key)).toEqual(["- card 1"]);
    expect(split.restItems.map((entry: { key: string }) => entry.key)).toEqual([pane(2), pane(3)]);
  });
});

describe("Nous prompt keeps the action-critical sections (engineer project bK8s_7x0U6uS, stable 6/12 22:43Z INBOX turns)", async () => {
  const { renderNousWorldSections } = await import("../src/nous/digest.js");
  const { fitPrompt: fitSections, relevantParts } = await import("../src/nous/retrieval.js");
  it("never leaves out Waiting for the operator now or Open plans before Goals, Parked plans, Open tasks or Shared memory", () => {
    const notification = (index: number) => ({ id: `notification:n${index}`, source: "AGENT", kind: "INFO", severity: "INFO", title: `Backup of vm${index} finished`, body: null, roomId: null, paneId: null });
    const world = renderNousWorldSections({ rooms: [], notifications: Array.from({ length: 12 }, (_, index) => notification(index)), plans: [], tasks: [], trains: "",
      decisions: [], notes: [], now: "2026-12-06T22:43:00.000Z", goals: `## Goals\n${"- [nous_goal:g] mail copilot inbox triage zebra\n".repeat(470)}` } as never);
    const bulky = (name: string, rank: number, size: number) => ({ name, rank, entries: true, text: `## ${name}\n${"- zebra mail inbox triage row\n".repeat(Math.ceil(size / 30))}`.slice(0, size) });
    const parts = [...world.filter((part) => part.text.trim()), bulky("Parked plans", 6, 11_366), bulky("Open tasks", 5, 30_194), bulky("Shared Nous memory", 3, 55_761),
      bulky("Operator facts and rules", 9, 21_113), { name: "the conversation's oldest part", rank: 8, text: "x".repeat(20_048) }];
    const { left, text } = fitSections(relevantParts(parts, "zebra mail inbox triage"), 120_000);
    const leftNames = left.map((part) => part.name);
    expect(leftNames).not.toContain("Waiting for the operator now");
    expect(leftNames).not.toContain("Open plans");
    expect(text).toContain("## Open plans\n- none");
    expect(text).toContain("Backup of vm11 finished");
    expect(leftNames).toEqual(expect.arrayContaining(["Shared Nous memory", "Open tasks"]));
  });
  it("never leaves out Operator facts and rules or Operator requests waiting, however tight the budget (operator 18/12, PROBLEMS Π9)", () => {
    const world = renderNousWorldSections({ rooms: [], notifications: [], plans: [], tasks: [], trains: "", decisions: [], notes: [], now: "2026-12-18T06:00:00.000Z",
      operatorFacts: `## Operator facts and rules\n${"- rule\n".repeat(4_000)}`, requestsWaiting: `## Operator requests waiting\n${"- request\n".repeat(3_000)}`,
      goals: `## Goals\n${"### [nous_goal:g] improve spaceapp daily\n".repeat(550)}` } as never).filter((part) => part.text.trim());
    const { left, text } = fitSections(world, 10_000);
    expect(left.map((part) => part.name)).toContain("Goals");
    expect(text).toContain("## Operator facts and rules");
    expect(text).toContain("## Operator requests waiting");
  });
  it("keeps the Goals over lessons of about its size (stable 7/12: Goals 22.7k left 38 of 125 INBOX turns, lessons 21.4k stayed)", () => {
    const world = renderNousWorldSections({ rooms: [], notifications: [], plans: [], tasks: [], trains: "", decisions: [], notes: [], now: "2026-12-07T06:00:00.000Z",
      goals: `## Goals\n${"### [nous_goal:g] improve spaceapp daily\n".repeat(550)}` } as never).filter((part) => part.text.trim());
    const parts = [...world, { name: "your lessons about this", rank: 8, text: "l".repeat(21_400) }];
    const { left } = fitSections(parts, parts.reduce((sum, part) => sum + part.text.length + 2, 0) - 15_000);
    expect(left.map((part) => part.name)).toEqual(["your lessons about this"]);
  });
});

describe("Nous prompt keeps a copilot round's reviews (engproj:wwFnhd5Vtsa3, stable 19/12 15:21Z: four DESK reviews logged unseen)", () => {
  it("an INBOX turn past its budget keeps the reviews and logs none unseen", async () => {
    const { mkdtemp, readdir, readFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const stepLogRoot = await mkdtemp(join(tmpdir(), "nous-review-unseen-"));
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const sections = [{ name: "The world now", rank: null, text: `## The world now\n${lines("- world row", 1200)}` }, { name: "Rooms and panes", rank: null, text: `## Rooms and panes\n${lines("- pane row", 900)}` }];
    const service = createNousService({
      repository: new InMemoryNousRepository(), runner: async (input) => { requests.push(input); return { text: "NOTHING_NEW", isError: false }; }, tools: { execute: vi.fn(async () => ({ ok: true, display: "did", result: "r" })) },
      world: async () => ({ text: sections.map((part) => part.text).join("\n\n"), sections, overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }), saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => {}) } as never,
      executeAction: vi.fn(async () => "ok"), limits: { inboxDebounceMs: 10 }, stepLogRoot
    });
    const reviews = [["MAIL", "mailrev:qj_v9bDbJ1X4"], ["MAIL", "mailrev:mSeT9rVqEf-B"], ["MARKETING", "mktpost:_nFkXOmEoLNB"]] as const;
    // The line and items as copilot-round.ts builds them: the line names each review by id, each item's own line differs.
    const line = `Copilot round: MAIL has 2 open items, the oldest 12 h with no move: read its items (space_copilot_items), then answer each one or brief the copilot on it (${reviews.map(([, id]) => `REVIEW ${id} "Review ${id}"`).join("; ")}).`;
    const items = reviews.map(([copilot, id]) => ({ key: `review:${id}`, kind: "REVIEW" as const, line: `${copilot} review ${id} "Review ${id}": decide it.`, review: id }));
    expect(sections.reduce((sum, part) => sum + part.text.length, 0)).toBeGreaterThan(promptBudgetFor("INBOX"));
    await service.notice(owner, "copilot-round:MAIL", line, undefined, { soonMs: 10, items });
    await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0), { timeout: 8_000 });
    await service.idle(owner);
    const prompt = requests[0]!.prompt;
    expect(prompt.length).toBeLessThanOrEqual(promptBudgetFor("INBOX"));
    for (const [, id] of reviews) expect(prompt).toContain(id);
    expect(prompt).toMatch(/The world now: [\d,]+ characters left out of this turn/);
    const folder = join(stepLogRoot, encodeURIComponent(owner));
    const steps = (await Promise.all((await readdir(folder)).map((file) => readFile(join(folder, file), "utf8")))).join("").split("\n").filter(Boolean).map((row) => JSON.parse(row) as { step: string; unseen?: string[] });
    expect(steps.find((entry) => entry.step === "turn.prompt")).toMatchObject({ unseen: [] });
  });
});

describe("Nous prompt: a stalled plan named by its id is seen (plan clipboard:kDcP47fSxAof 3, stable 20/12: 128 plan items logged unseen)", () => {
  it("a STANDING line that shows the plan as [id] logs no unseen item", async () => {
    const { mkdtemp, readdir, readFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const stepLogRoot = await mkdtemp(join(tmpdir(), "nous-plan-unseen-"));
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const service = createNousService({
      repository: new InMemoryNousRepository(), runner: async (input) => { requests.push(input); return { text: "NOTHING_NEW", isError: false }; }, tools: { execute: vi.fn(async () => ({ ok: true, display: "did", result: "r" })) },
      world: async () => ({ text: "## The world now\n- row", sections: [], overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }), saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => {}) } as never,
      executeAction: vi.fn(async () => "ok"), limits: { inboxDebounceMs: 10 }, stepLogRoot
    });
    // As standing-orders.ts builds them: the text lists "- [id] title", the item's own line says "Stalled plan [id] …".
    const items = [{ key: "plan:clipboard:P1", kind: "PLAN" as const, plan: "clipboard:P1", line: "Stalled plan [clipboard:P1] \"Sell\" 95%, unchanged 28.8 h: one concrete action now." }];
    await service.standing(owner, "STANDING", "## Stalled plans\n- [clipboard:P1] \"Sell\" 95%", { items });
    await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0), { timeout: 8_000 });
    await service.idle(owner);
    expect(requests[0]!.prompt).not.toContain("Stalled plan [clipboard:P1]");
    const folder = join(stepLogRoot, encodeURIComponent(owner));
    const steps = (await Promise.all((await readdir(folder)).map((file) => readFile(join(folder, file), "utf8")))).join("").split("\n").filter(Boolean).map((row) => JSON.parse(row) as { step: string; unseen?: string[] });
    expect(steps.find((entry) => entry.step === "turn.prompt")).toMatchObject({ unseen: [] });
  });
});
