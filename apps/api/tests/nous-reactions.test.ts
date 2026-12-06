import { describe, expect, it, vi } from "vitest";
import { nousReactionInputSchema, nousSendInputSchema } from "@space/contracts";
import { InMemoryNousRepository } from "@space/db";
import { createNousService, type NousRunner } from "../src/nous/service.js";

const owner = "user:reactions";

// Operator nous_msg:b1e70172 (plan clipboard:rffIa5wou-MH): Messenger-style reactions reach Nous without a reply; Reply quotes the message.
describe("reactions and replies in the Nous chat", () => {
  it("a reaction starts no turn, the next turn reads it; a reply carries the quoted message", async () => {
    const repository = new InMemoryNousRepository();
    const prompts: string[] = [];
    const runner: NousRunner = async (input) => { prompts.push(input.prompt); return { text: `Answer ${prompts.length}.`, isError: false }; };
    const service = createNousService({
      repository, runner, tools: { execute: vi.fn(async () => ({ ok: true, display: "", result: "" })) as never },
      world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never, saveSettings: async (_owner, value) => value,
      notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) } as never, executeAction: vi.fn(async () => ""),
      autonomous: false, limits: { inboxDebounceMs: 5 }
    });
    const asked = await service.send(owner, "Πες μου κάτι", { person: true });
    await service.idle(owner);
    const answer = (await repository.listMessages(owner, 30)).find((message) => message.kind === "ANSWER")!;

    const reacted = await service.react(owner, answer.id, "❤️");
    expect(reacted?.meta.reaction).toMatchObject({ emoji: "❤️" });
    expect(await service.react(owner, asked.id, "👍")).toBeNull();
    expect((await service.react(owner, answer.id, "😆"))?.meta.reaction).toMatchObject({ emoji: "😆" });
    await service.idle(owner);
    expect(prompts).toHaveLength(1);
    expect((await repository.listMessages(owner, 30)).filter((message) => message.kind === "ANSWER")).toHaveLength(1);

    const reply = await service.send(owner, "Γιατί;", { person: true, quoteId: answer.id });
    expect(reply.meta.quote).toEqual({ id: answer.id, kind: "ANSWER", text: "Answer 1." });
    await service.idle(owner);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain(`Operator reacted 😆 to your message [${answer.id}]`);
    expect(prompts[1]).not.toContain("reacted ❤️");
    expect(prompts[1]).toContain(`(replying to your message [${answer.id}]: "Answer 1."): Γιατί;`);

    expect((await service.react(owner, answer.id, null))?.meta).not.toHaveProperty("reaction");
    const gone = await service.send(owner, "Και αυτό;", { person: true, quoteId: "nous_msg:missing01" });
    expect(gone.meta).not.toHaveProperty("quote");
    await service.idle(owner);
    expect(prompts[2]).not.toContain("Operator reacted");
  });

  it("takes only the six reactions and a message id as the quote", () => {
    expect(nousReactionInputSchema.safeParse({ emoji: "👍" }).success).toBe(true);
    expect(nousReactionInputSchema.safeParse({ emoji: null }).success).toBe(true);
    expect(nousReactionInputSchema.safeParse({ emoji: "🍕" }).success).toBe(false);
    expect(nousSendInputSchema.safeParse({ content: "x", quoteId: "nous_msg:abcdef12" }).success).toBe(true);
    expect(nousSendInputSchema.safeParse({ content: "x", quoteId: "pane:abcdef12" }).success).toBe(false);
  });
});
