import { InMemoryNousRepository } from "@space/db";
import type { NousDecision, NousMessage } from "@space/contracts";
import { describe, expect, it } from "vitest";
import { loadPreviewRequests, previewAskedFor as askedFor, recipientNames, type PreviewRequests } from "../src/nous/preview-first.js";
import { kindRead } from "./support/text-read-fake.js";

const previewAskedFor = (found: PreviewRequests, ask: Parameters<typeof askedFor>[1]) => askedFor(found, ask, kindRead("SEND", "στείλε το", "Στείλτε το"));

const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 17, minute)).toISOString();
const message = (id: string, kind: NousMessage["kind"], content: string, minute: number, replyTo?: string[]) =>
  ({ id, ownerUserId: "user:operator", turnId: null, kind, status: "DONE", content, meta: replyTo ? { replyTo } : {}, createdAt: at(minute), updatedAt: at(minute) }) as NousMessage;
const approved = (title: string, minute: number, answer: string, recipients?: string[]) =>
  ({ id: `nous_decision:${minute}`, title, createdAt: at(minute), answer, status: "APPROVED", refs: recipients ? { recipients } : {} }) as unknown as NousDecision;
const send = { title: "Send the ElevenLabs startup grant reply", body: "Draft attached.", recipients: ["startups@elevenlabs.io"] };

describe("preview-first (3/12 REVIEW, metric:tool:space_ask_operator)", () => {
  it("names recipients by their domain, or a provider address by its first name", () => {
    expect(recipientNames(["startups@elevenlabs.io", "john.smith@gmail.com", "a@shop.co.uk", "x@ab.io"])).toEqual(["elevenlabs", "john", "shop"]);
  });

  it("matches a hyphenated recipient name without throwing (example-labs.com, 9/12)", async () => {
    const request = { message: message("nous_msg:c", "OPERATOR", "Show me the Example-Labs mail before it goes", 20), replies: [] };
    expect(await previewAskedFor({ requests: [request], orders: [], approved: [] }, { title: "Reply", body: "", recipients: ["team@example-labs.com"] })).toBe("nous_msg:c");
  });

  it("holds a send whose preview the operator asked for, by a reply naming the recipient, until the operator's own yes or order", async () => {
    // ElevenLabs 2/12 17:20Z: the operator's words name nothing; Nous's answer to them names the recipient.
    const request = { message: message("nous_msg:ask", "OPERATOR", "Να δω το κείμενο πριν σταλεί", 20), replies: [message("nous_msg:r1", "ANSWER", "I will draft the ElevenLabs reply first.", 21, ["nous_msg:ask"])] };
    const found: PreviewRequests = { requests: [request], orders: [], approved: [] };
    expect(await previewAskedFor(found, send)).toBe("nous_msg:ask");
    expect(await previewAskedFor(found, { title: "Send the invoice to Hetzner", body: "", recipients: ["billing@hetzner.com"] })).toBeNull();
    // An allowance's approval is not the operator's yes; theirs is.
    expect(await previewAskedFor({ ...found, approved: [{ ...approved("Send the ElevenLabs reply", 30, "Approved by allowance maySend"), refs: { recipients: ["startups@elevenlabs.io"], answeredBy: "ALLOWANCE" } }] }, send)).toBe("nous_msg:ask");
    expect(await previewAskedFor({ ...found, approved: [approved("Send the ElevenLabs reply", 30, "APPROVE", ["startups@elevenlabs.io"])] }, send)).toBeNull();
    // An order in the dialogue whose answer names the subject ends it; one about something else does not.
    const order = (content: string, reply: string) => ({ message: message("nous_msg:o", "OPERATOR", content, 40), replies: [message("nous_msg:r2", "ANSWER", reply, 41, ["nous_msg:o"])] });
    expect(await previewAskedFor({ ...found, orders: [order("στείλε το", "Sent the ElevenLabs reply.")] }, send)).toBeNull();
    expect(await previewAskedFor({ ...found, orders: [order("στείλε το", "Sent the Hetzner invoice.")] }, send)).toBe("nous_msg:ask");
    // A later message on the subject that orders no send, or that no model read, ends nothing.
    expect(await previewAskedFor({ ...found, orders: [order("Τι έγινε με το ElevenLabs;", "The draft waits.")] }, send)).toBe("nous_msg:ask");
    expect(await askedFor({ ...found, orders: [order("στείλε το", "Sent the ElevenLabs reply.")] }, send)).toBe("nous_msg:ask");
    // The ask may name the request itself.
    expect(await previewAskedFor({ requests: [{ message: message("nous_msg:h", "OPERATOR", "Να δω το εμαιλ πριν φυγει αυστηρά!!", 10), replies: [] }], orders: [], approved: [] },
      { title: "Send the HeyGen mail", body: "As asked in nous_msg:h", recipients: ["hello@heygen.com"] })).toBe("nous_msg:h");
  });

  it("loads the requests, the later orders and Nous's replies to each from the repository", async () => {
    const repository = new InMemoryNousRepository();
    const add = async (kind: NousMessage["kind"], content: string, replyTo?: string[]) => {
      const row = await repository.addMessage({ ownerUserId: "user:operator", turnId: null, kind, status: "DONE", content, ...(replyTo ? { meta: { replyTo } } : {}) });
      await new Promise((resolve) => setTimeout(resolve, 2));
      return row;
    };
    await add("OPERATOR", "στείλε το");
    const ask = await add("OPERATOR", "Να δω το κείμενο πριν σταλεί");
    const reply = await add("ANSWER", "The ElevenLabs draft comes to you first.", [ask.id]);
    const other = await add("OPERATOR", "Τι καιρό κάνει;");
    const order = await add("OPERATOR", "Στείλτε το");
    const found = await loadPreviewRequests(repository, "user:operator");
    expect(found.requests.map((said) => [said.message.id, said.replies.map((row) => row.id)])).toEqual([[ask.id, [reply.id]]]);
    // The order before the request is not one.
    expect(found.orders.map((said) => said.message.id)).toEqual([order.id, other.id]);
    expect(await previewAskedFor(found, send)).toBe(ask.id);
  });
});
