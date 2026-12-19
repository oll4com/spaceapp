// Operator 19/12: the Mail Copilot's memories are its rules, checked by Nous's rule review and shown in Mail Copilot › Rules.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type { MailCopilotMemoryCreate } from "@space/contracts";
import { InMemoryMailCopilotRepository } from "@space/db";
import { MAIL_RULES_BASE, mailRules, saveMailRule, wireMailRuleReview } from "../src/mail-copilot/rule-review.js";
import type { RuleReviewEnv } from "../src/nous/rule-review.js";

const owner = "user:operator";
const base = { contactEmail: null, domain: null, accountEmail: null, tags: [] as string[], source: "AGENT" as const, confidence: 0.8, pinned: false };

describe("Mail Copilot rules", () => {
  it("reads every memory but contacts and records as a rule, and a fix replaces its rules in their scope", async () => {
    const repository = new InMemoryMailCopilotRepository();
    const mail = { listMemory: (who: string, query: object) => repository.listMemory(who, query), forgetMemory: (who: string, id: string) => repository.deleteMemory(who, id),
      rememberMemory: (who: string, input: MailCopilotMemoryCreate) => repository.upsertMemory({ ownerUserId: who, ...base, ...input, key: input.key ?? null, contactEmail: input.contactEmail ?? null,
        domain: input.domain ?? null, accountEmail: input.accountEmail ?? null }) };
    const broad = await repository.upsertMemory({ ownerUserId: owner, ...base, kind: "FACT", key: "example.invalid customer orders: what to say", text: "No date, no shipment promise.", domain: "example.invalid", pinned: true });
    const twin = await repository.upsertMemory({ ownerUserId: owner, ...base, kind: "PREFERENCE", key: "example.invalid orders twin", text: "Never promise a date." });
    await repository.upsertMemory({ ownerUserId: owner, ...base, kind: "CONTACT", key: "Ann", text: "Ann at Acme" });
    await repository.upsertMemory({ ownerUserId: owner, ...base, kind: "FACT", key: "old", text: "kept as a record", tags: ["operator-record"] });
    await repository.upsertMemory({ ownerUserId: owner, ...base, kind: "LESSON", key: "fix: a bounce", text: "was sent to the copilot to fix", tags: ["fix"] });
    await repository.upsertMemory({ ownerUserId: owner, ...base, kind: "LESSON", key: null, text: "the operator changed the reply", tags: ["review-edit"] });

    const rules = mailRules(await repository.listMemory(owner, {}));
    expect(rules.map((rule) => rule.id).sort()).toEqual([broad.id, twin.id].sort());
    expect(rules.find((rule) => rule.id === broad.id)).toMatchObject({ title: "example.invalid customer orders: what to say", tags: ["FACT"] });

    const saved = await saveMailRule(mail, owner, { title: "example.invalid placed orders", body: "Rule: no date for a placed order\nDoes not apply: a stock question", tags: ["operator-rule", "FACT"], replaces: [broad.id, twin.id] });
    const after = await repository.listMemory(owner, {});
    expect(after.map((memory) => memory.id)).not.toContain(broad.id);
    expect(after.map((memory) => memory.id)).not.toContain(twin.id);
    expect(after.find((memory) => memory.id === saved.id)).toMatchObject({ kind: "FACT", domain: "example.invalid", pinned: true, source: "USER", tags: ["operator-rule"] });

    // NOT_A_RULE: kept as a record, out of the rules.
    const record = await saveMailRule(mail, owner, { title: "example.invalid placed orders", body: "a one-off", tags: ["operator-record", "rule-review"], replaces: [saved.id] });
    expect(mailRules(await repository.listMemory(owner, {})).map((rule) => rule.id)).not.toContain(record.id);
  });

  it("serves Mail Copilot › Rules and claims only its own findings' cards", async () => {
    const repository = new InMemoryMailCopilotRepository();
    const rule = await repository.upsertMemory({ ownerUserId: owner, ...base, kind: "PREFERENCE", key: "tone", text: "Short replies." });
    await repository.upsertMemory({ ownerUserId: owner, ...base, kind: "CONTACT", key: "Ann", text: "Ann at Acme" });
    const ownRoot = mkdtempSync(join(tmpdir(), "mail-rule-review-"));
    mkdirSync(join(ownRoot, "mail-rule-review"));
    writeFileSync(join(ownRoot, "mail-rule-review", "state.json"), JSON.stringify({ [owner]: { reviewed: {}, findings: [{ id: "rulefind:mine" }], last: null } }));
    const app = Fastify();
    const env = { ownRoot, routeOptions: {}, late: {}, owner: async () => owner, assertPerson: () => undefined, store: { getUserSettings: () => null } } as unknown as RuleReviewEnv;
    const review = wireMailRuleReview(app, env, { listMemory: (who, query) => repository.listMemory(who, query), rememberMemory: async () => ({ id: "x" }) as never, forgetMemory: async () => true })!;
    const view = (await app.inject({ method: "GET", url: MAIL_RULES_BASE })).json();
    expect(view.rules.map((entry: { id: string }) => entry.id)).toEqual([rule.id]);
    expect(view.canReview).toBe(true);
    expect(await review.has(owner, "rulefind:mine")).toBe(true);
    expect(await review.has(owner, "rulefind:nous")).toBe(false);
    await app.close();
  });
});
