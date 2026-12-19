import { describe, expect, it } from "vitest";
import { NOUS_RULE_PENDING_TAG, nousDecisionSchema, pendingRuleTags, type NousDecision } from "@space/contracts";
import type { NewNousDecision } from "@space/db";
import type { MemoryEntryLite } from "../src/nous/operator-facts.js";
import { createRuleReview, nextBatch, parseRuleReview, RULE_REVIEW_AGAIN_MS, RULE_REVIEW_EVERY_MS, RULE_REVIEW_INTAKE_WAIT_MS, RULE_REVIEW_OWNER, type RuleReviewDeps, type RuleReviewState } from "../src/nous/rule-review.js";

// Operator 17/12: the rules are reviewed in batches three times a day, a cheap model proposes and Opus checks, findings wait for the operator's yes, a fix supersedes the old rules.
const owner = RULE_REVIEW_OWNER;
const now = Date.parse("2026-12-17T12:00:00.000Z");
const rule = (id: string, title: string, body: string, date = "2026-12-05"): MemoryEntryLite => ({ id, date, createdAt: `${date}T00:00:00.000Z`, title, body, tags: ["operator-rule"] });
const busy = rule("space_memory:busy", "Busy pane: open a new pane", "When Nous sends text to a busy pane, open a new pane instead.");
const busyAgain = rule("space_memory:busy2", "Never queue text to a busy pane", "A busy pane never gets queued text; a new pane opens.", "2026-12-06");
const ovh = rule("space_memory:ovh", "OVH billing", "Never pay or change the card on OVH without asking first.");
const answerNote = rule("space_memory:go", "Operator answer: προχώρησέ το κανονικά", "Operator answer to decision nous_decision:x: proceed");

function harness(first: string) {
  let text = first;
  let rules = [busy, busyAgain, ovh, answerNote];
  let stored: Record<string, RuleReviewState> = {};
  const saved: Array<{ title: string; body: string; tags: string[] }> = [], decisions: NewNousDecision[] = [], withdrawn: string[] = [], prompts: string[] = [], vetted: string[] = [];
  // Opus keeps the proposals unless a test says otherwise.
  let vet: ((prompt: string) => string) | null = null;
  let clock = now;
  const deps: RuleReviewDeps = {
    rules: async () => rules,
    messages: async () => [{ id: "nous_msg:1", content: "the busy pane rule was only for panes doing other unfinished work", createdAt: "2026-12-17T02:51:00.000Z" }],
    language: async () => "Greek",
    ask: async (input) => { prompts.push(input.prompt); return { text, model: "gpt-5.6-luna", tokens: null, costUsd: null }; },
    vet: async (input) => { vetted.push(input.prompt); return { text: vet ? vet(input.prompt) : input.prompt.split("## Proposed findings (data)\n")[1]!.split("\n\n")[0]!, model: "claude-opus-5-5", tokens: null, costUsd: null }; },
    save: async (input) => {
      saved.push(input);
      const gone = new Set([...input.body.matchAll(/supersedes=([\w:]+)/g)].map((match) => match[1]));
      rules = [{ ...rule(`space_memory:new${saved.length}`, input.title, input.body), tags: input.tags }, ...rules.filter((item) => !gone.has(item.id))];
      return { id: `space_memory:new${saved.length}` };
    },
    decide: async (input) => { decisions.push(input); return nousDecisionSchema.parse({ ...input, id: `nous_decision:decid${decisions.length}`, status: "OPEN", answer: null, outcome: null, createdAt: new Date(clock).toISOString(), answeredAt: null }) as NousDecision; },
    withdraw: async (_owner, id) => { withdrawn.push(id); },
    store: { read: async () => structuredClone(stored), write: async (entries) => { stored = structuredClone(entries); } },
    stepLog: () => undefined,
    now: () => clock
  };
  return { review: createRuleReview(deps), add: (item: MemoryEntryLite) => { rules = [item, ...rules]; }, answerWith: (next: string) => { text = next; }, vetWith: (next: typeof vet) => { vet = next; }, vetted, saved, decisions, withdrawn, prompts, state: () => stored[owner]!, advance: (ms: number) => { clock += ms; } };
}

const findings = JSON.stringify({ findings: [
  { kind: "CONFLICT", ruleIds: ["space_memory:busy", "space_memory:busy2", "space_memory:invented"], problem: "Ο κανόνας 5/12 ήταν για μία περίπτωση.", question: "Να περιοριστεί;",
    fix: { title: "Busy pane: new pane only for unrelated work", body: "A pane busy with other unfinished work gets new work in a new pane; text about the same project may still go to it." } },
  { kind: "OUTDATED", ruleIds: ["space_memory:go"], problem: "Απάντηση σε μία κάρτα.", question: "Να μείνει ως καταγραφή;", fix: null, untag: true },
  { kind: "CONFLICT", ruleIds: ["space_memory:nope"], problem: "unknown ids only", question: "?" }
] });

describe("rule review", () => {
  it("groups related rules in a batch and keeps findings only for its rules", () => {
    const batch = nextBatch([busy, busyAgain, ovh], {}, now);
    expect(batch.slice(0, 2).map((item) => item.id).sort()).toEqual(["space_memory:busy", "space_memory:busy2"]);
    expect(nextBatch([busy], { [busy.id]: new Date(now - 1_000).toISOString() }, now)).toEqual([]);
    expect(nextBatch([busy], { [busy.id]: new Date(now - RULE_REVIEW_AGAIN_MS - 1).toISOString() }, now)).toEqual([busy]);
    const parsed = parseRuleReview(`ok ${findings}`, new Set([busy.id, busyAgain.id, answerNote.id]))!;
    expect(parsed.map((item) => item.ruleIds)).toEqual([["space_memory:busy", "space_memory:busy2"], ["space_memory:go"]]);
    expect(parseRuleReview("no json", new Set())).toBeNull();
    // A malformed finding drops only itself.
    expect(parseRuleReview(JSON.stringify({ findings: [{ kind: "WRONG", ruleIds: [busy.id] }, { kind: "UNCLEAR", ruleIds: [busy.id], problem: "p", question: "q" }] }), new Set([busy.id]))!
      .map((item) => item.kind)).toEqual(["UNCLEAR"]);
  });

  it("asks the operator once per batch, applies an approved fix as a superseding rule and withdraws the answered decision", async () => {
    const { review, add, answerWith, saved, decisions, withdrawn, prompts, state, advance } = harness(findings);
    expect(await review.tick("user:someone")).toBe(false);
    expect(await review.tick(owner)).toBe(true);
    expect(prompts[0]).toContain("only for panes doing other unfinished work");
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.refs.ruleReview?.findingIds).toHaveLength(2);
    expect(state().findings.map((item) => [item.kind, item.status, item.decisionId])).toEqual([["CONFLICT", "OPEN", "nous_decision:decid1"], ["OUTDATED", "OPEN", "nous_decision:decid1"]]);
    expect(await review.tick(owner)).toBe(false); // three runs a day
    add(rule("space_memory:later", "Busy pane: open a new pane for new work", "A busy pane gets new work in a new pane.", "2026-12-16"));
    answerWith(JSON.stringify({ findings: [{ kind: "HARMFUL", ruleIds: ["space_memory:later", "space_memory:busy"], problem: "Μπλοκάρει.", question: "Αλλαγή;", fix: { title: "Busy pane: a new pane for new work", body: "Merged." } }] }));
    advance(RULE_REVIEW_EVERY_MS + 1);
    expect(await review.tick(owner, true)).toBe(true);
    expect(decisions).toHaveLength(1); // one card at a time: the card above still waits
    expect(state().findings[0]).toMatchObject({ kind: "HARMFUL", status: "OPEN", decisionId: null });

    const [, tooBroad, notARule] = state().findings;
    await review.answer(owner, tooBroad!.id, { choice: "APPLY" });
    expect(saved[0]).toMatchObject({ title: "Busy pane: new pane only for unrelated work", tags: ["operator-rule", "operator-source-verified", "rule-review"] });
    expect(saved[0]!.body).toContain("supersedes=space_memory:busy, supersedes=space_memory:busy2");
    expect(withdrawn).toEqual([]);
    await review.answer(owner, notARule!.id, { choice: "APPLY" });
    expect(saved[1]!.tags).toEqual(["operator-record", "rule-review"]);
    expect(saved[1]!.body).toContain("supersedes=space_memory:go");
    expect(withdrawn).toEqual(["nous_decision:decid1"]);
    await expect(review.answer(owner, tooBroad!.id, { choice: "KEEP" })).rejects.toThrow(/already answered/);
    await expect(review.answer("user:someone", tooBroad!.id, { choice: "KEEP" })).rejects.toThrow(/Only the operator/);

    // The finding that waited gets its own card once the first is answered.
    add(rule("space_memory:later2", "Another rule", "Something else entirely.", "2026-12-17"));
    answerWith(JSON.stringify({ findings: [] }));
    advance(RULE_REVIEW_EVERY_MS + 1);
    expect(await review.tick(owner)).toBe(true);
    expect(decisions).toHaveLength(2);
    expect(decisions[1]!.refs.ruleReview?.findingIds).toEqual([state().findings[0]!.id]);
  });

  it("never cards a finding without wording, and Approve closes it so no card comes back (operator 18/12: 11 Approves looped)", async () => {
    const unclear = { kind: "UNCLEAR", ruleIds: ["space_memory:ovh"], problem: "Ποιο λάθος;", question: "Ποια ενέργεια;", fix: null };
    const { review, add, answerWith, decisions, state, advance } = harness(JSON.stringify({ findings: [unclear] }));
    await review.tick(owner);
    expect(decisions).toHaveLength(0);
    expect(state().findings[0]).toMatchObject({ kind: "UNCLEAR", status: "OPEN", decisionId: null });

    // A card that already holds it (older state): Approve keeps the rules, then a new intake and a full run ask nothing again.
    const id = state().findings[0]!.id;
    expect(await review.answerDecision(owner, [id], "APPROVED", null)).toMatch(/^1: Kept/);
    expect(state().findings[0]!.status).toBe("KEPT");
    add({ ...rule("space_memory:p1", "New", "A new rule."), tags: [NOUS_RULE_PENDING_TAG] });
    answerWith(JSON.stringify({ findings: [unclear] }));
    advance(RULE_REVIEW_EVERY_MS + RULE_REVIEW_AGAIN_MS + 1);
    await review.tick(owner, true);
    expect(decisions).toHaveLength(0);
    expect(state().findings.filter((item) => item.status === "OPEN")).toHaveLength(0);
  });

  it("applies the numbers the decision's answer names, keeps the others, and saves the operator's own wording verbatim", async () => {
    const { review, saved, state } = harness(findings);
    await review.tick(owner);
    const ids = state().findings.map((item) => item.id);
    expect(await review.answerDecision(owner, ids, "ANSWERED", "μόνο το 2")).toMatch(/^1: Kept.*2: Kept 1 entry as records/);
    expect(saved).toHaveLength(1);
    expect(await review.answerDecision(owner, ids, "ANSWERED", "όχι")).toMatch(/No numbers/);

    const other = harness(findings);
    await other.review.tick(owner);
    const first = other.state().findings[0]!;
    await expect(other.review.answer(owner, first.id, { choice: "WORDING", text: "Νέο pane μόνο για άσχετη δουλειά." })).resolves.toMatchObject({ status: "REWORDED" });
    expect(other.saved[0]!.body).toContain("verbatim:\nΝέο pane μόνο για άσχετη δουλειά.");
    expect(other.saved[0]!.title).toBe("Operator: Νέο pane μόνο για άσχετη δουλειά.");
  });

  it("lets Opus drop and correct the proposals, reading only the rules they cite", async () => {
    const { review, vetWith, vetted, decisions, state } = harness(findings);
    vetWith(() => JSON.stringify({ findings: [{ kind: "CONFLICT", ruleIds: ["space_memory:busy"], problem: "Μόνο για panes με άλλη ημιτελή δουλειά.", question: "Να περιοριστεί;",
      fix: { title: "Busy pane: a new pane only while it does other unfinished work", body: "Text about the same project may still go to it." } }] }));
    await review.tick(owner);
    expect(vetted[0]).toContain("space_memory:busy2");
    expect(vetted[0]).not.toContain("OVH billing");
    expect(state().findings.map((item) => [item.kind, item.ruleIds, item.fix?.title])).toEqual([["CONFLICT", ["space_memory:busy"], "Busy pane: a new pane only while it does other unfinished work"]]);
    expect(decisions).toHaveLength(1);

    // Opus not answering: nothing reaches the operator and the rules wait for the next run.
    const other = harness(findings);
    other.vetWith(() => "no json");
    expect(await other.review.tick(owner)).toBe(false);
    expect(other.state()).toMatchObject({ reviewed: {}, findings: [], last: { status: "FAILED" } });
    expect(other.decisions).toEqual([]);
  });

  it("waits for the next run after a failed review without marking the rules reviewed", async () => {
    const { review, prompts, decisions, state, advance } = harness("not json");
    expect(await review.tick(owner)).toBe(false);
    expect(state().last).toMatchObject({ status: "FAILED" });
    expect(state().reviewed).toEqual({});
    advance(RULE_REVIEW_EVERY_MS - 1);
    expect(await review.tick(owner)).toBe(false);
    expect(prompts).toHaveLength(1);
    advance(2);
    await review.tick(owner);
    expect(prompts).toHaveLength(2);
    expect(decisions).toEqual([]);
    const view = await review.view(owner);
    expect(view).toMatchObject({ canReview: true, review: { status: "FAILED", reviewed: 0 } });
    expect(view.rules).toHaveLength(4);
    expect((await review.view("user:someone")).findings).toEqual([]);
  });

  it("writes a new rule in the rule format before it binds, restates old ones itself, and undoes on the operator's word (operator 17/12)", async () => {
    expect(pendingRuleTags(["operator-rule", "operator-source-verified"])).toEqual([NOUS_RULE_PENDING_TAG, "operator-source-verified"]);
    expect(pendingRuleTags(["operator-fact"])).toEqual(["operator-fact"]);
    const { review, add, answerWith, vetWith, vetted, prompts, saved, decisions, state, advance } = harness(JSON.stringify({ findings: [] }));
    expect(await review.tick(owner)).toBe(true); // the first run: every rule, nothing found
    expect(await review.tick(owner)).toBe(false); // no new rule: the intake asks nothing
    expect(prompts).toHaveLength(1);
    const fresh = { ...rule("space_memory:azure", "Only Codex Azure", "Use only Codex Azure for the OVH billing card.", "2026-12-17"), tags: [NOUS_RULE_PENDING_TAG, "operator-source-verified"] };
    add(fresh);
    expect((await review.view(owner)).rules.find((item) => item.id === fresh.id)?.pending).toBe(true);
    // The cheap model forgets the new rule; Opus still reads and writes it.
    answerWith(JSON.stringify({ findings: [{ kind: "RESTATE", ruleIds: [ovh.id], problem: "Χωρίς μορφή.", question: "-", fix: { title: "OVH billing", body: "Rule: ask before paying on OVH" } }] }));
    vetWith(() => JSON.stringify({ findings: [
      { kind: "NEW", ruleIds: [fresh.id], problem: "Νέος κανόνας.", question: "-", fix: { title: "Codex Azure for the public-host task only", body: "Rule: ...\nApplies when: the public-host task" } },
      { kind: "RESTATE", ruleIds: [ovh.id], problem: "Χωρίς μορφή.", question: "-", fix: { title: "OVH billing", body: "Rule: ask before paying on OVH" } },
      { kind: "RESTATE", ruleIds: [ovh.id], problem: "one finding per rule", question: "-", fix: { title: "dropped", body: "dropped" } }] }));
    expect(await review.tick(owner)).toBe(true);
    expect(vetted[0]).toContain(`[${fresh.id}] (2026-12-17) [PENDING]`);
    expect(decisions).toEqual([]);
    expect(state().findings.map((item) => [item.kind, item.status, item.appliedBy])).toEqual([["NEW", "APPLIED", "AGENT"], ["RESTATE", "APPLIED", "AGENT"]]);
    expect(saved.map((item) => [item.title, item.tags[0]])).toEqual([["Codex Azure for the public-host task only", "operator-rule"], ["OVH billing", "operator-rule"]]);
    expect(saved[0]!.body).toContain(`supersedes=${fresh.id}`);

    const restate = state().findings[1]!;
    await expect(review.answer(owner, restate.id, { choice: "UNDO" })).resolves.toMatchObject({ status: "UNDONE" });
    expect(saved[2]).toMatchObject({ title: "OVH billing", body: expect.stringContaining("Never pay or change the card on OVH without asking first."), tags: ["operator-rule"] });
    expect(saved[2]!.body).toContain("supersedes=space_memory:new2");
    expect(Object.keys(state().kept ?? {})).toEqual(["space_memory:new3"]);
    await expect(review.answer(owner, restate.id, { choice: "UNDO" })).rejects.toThrow(/no rules to undo/);

    // A failed intake waits 30 minutes.
    add({ ...fresh, id: "space_memory:azure2" });
    answerWith("not json");
    expect(await review.tick(owner)).toBe(false);
    const asked = prompts.length;
    expect(await review.tick(owner)).toBe(false);
    expect(prompts).toHaveLength(asked);
    advance(RULE_REVIEW_INTAKE_WAIT_MS + 1);
    await review.tick(owner);
    expect(prompts).toHaveLength(asked + 1);
  });
});
