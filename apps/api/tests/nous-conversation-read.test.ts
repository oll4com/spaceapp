// No arbitrary limits: the 500 newest dialogue rows were 4.5 hours (23/12); an older operator message is still read by its id and by paging back.
import { describe, expect, it } from "vitest";
import { InMemoryNousRepository } from "@space/db";
import { conversationReader, NOUS_CONVERSATION_ROWS } from "../src/nous/conversation-read.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const owner = "user:operator";
const ctx = { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" } as never;

async function longDialogue() {
  const repository = new InMemoryNousRepository();
  const add = (kind: "OPERATOR" | "ANSWER" | "INBOX", content: string, meta = {}) => repository.addMessage({ ownerUserId: owner, turnId: null, kind, status: "DONE", content, meta });
  const first = await add("OPERATOR", "Keep the zebra invoices in Frankfurt", { person: true });
  await add("ANSWER", "Done: they stay there", { replyTo: [first.id] });
  await add("INBOX", "zebra pane finished");
  for (let index = 0; index < NOUS_CONVERSATION_ROWS; index++) await add("ANSWER", `answer ${index}`);
  return { first, read: conversationReader(repository) };
}

describe("the dialogue past its newest rows", () => {
  it("finds the operator's message by its whole id or a prefix, and only when it is asked for", async () => {
    const { first, read } = await longDialogue();
    expect((await read(owner)).some((row) => row.id === first.id)).toBe(false);
    for (const id of [first.id, first.id.slice(0, "nous_msg:".length + 8)]) expect((await read(owner, { ids: [id] }))[0]).toMatchObject({ id: first.id, content: first.content });
    expect(await read("user:other", { ids: [first.id] })).toEqual([]);
  });

  it("reads the operator's messages back to the time a check looks at, oldest first and once", async () => {
    const { first, read } = await longDialogue();
    const rows = await read(owner, { since: first.createdAt });
    expect(rows[0]).toMatchObject({ id: first.id });
    expect(rows).toHaveLength(NOUS_CONVERSATION_ROWS + 1);
    expect(await read(owner, { since: rows.at(-1)!.createdAt })).toHaveLength(NOUS_CONVERSATION_ROWS);
  });

  it("space_conversation finds the operator's old message with its answer at once, and says how to read the older rest", async () => {
    const { read } = await longDialogue();
    const tools = createNousTools({ listConversation: read } as unknown as NousToolDeps);
    const newest = await tools.execute("space_conversation", { q: "zebra invoices" }, ctx);
    expect(newest.result).toMatch(/Keep the zebra invoices in Frankfurt\n\n.*Nous: Done: they stay there/);
    expect(newest.result).not.toContain("zebra pane finished");
    const before = /"before": "([^"]+)"/.exec(newest.result)?.[1];
    expect(before).toBeTruthy();
    const older = await tools.execute("space_conversation", { q: "zebra", before }, ctx);
    expect(older.result).toContain("zebra pane finished");
    expect(older.result).not.toContain("Older:");
    expect((await tools.execute("space_conversation", { q: "giraffe" }, ctx)).result).toContain("No message matches those words.");
  });
});
