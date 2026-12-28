import type { NousRepository } from "@space/db";
import type { z } from "zod";
import { historyLines, rankByWords, warmFolds } from "./retrieval.js";
import { clipText, type schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";
import { NOUS_CONVERSATION_PAGE_CHARS } from "./tool-guards.js";

/** Technical: dialogue rows one read holds (the whole dialogue is 220 MB); space_conversation reads the older ones with `before`. */
export const NOUS_CONVERSATION_ROWS = 500;

/** The dialogue without tool rows; `ids` (or id prefixes), `since` and `q` add the operator's older messages (500 rows were 4.5 hours on 23/12; all of theirs are 1.2 MB). */
export function conversationReader(repository: Pick<NousRepository, "listMessages" | "listOperatorMessageRefs" | "getMessage" | "listOperatorMessages" | "listReplies">): NonNullable<NousToolDeps["listConversation"]> {
  return async (owner, { before, ids = [], since, q } = {}) => {
    const rows = await repository.listMessages(owner, NOUS_CONVERSATION_ROWS, 0, before ? { before } : {});
    if (since && (rows[0]?.createdAt ?? "") >= since) {
      const known = new Set(rows.map((row) => row.id));
      rows.unshift(...(await repository.listOperatorMessages(owner, { since, limit: Number.MAX_SAFE_INTEGER })).filter((row) => !known.has(row.id)).reverse());
    }
    const missing = ids.filter((id) => !rows.some((row) => row.id.startsWith(id)));
    const refs = missing.length ? (await repository.listOperatorMessageRefs(owner)).filter((ref) => missing.some((id) => ref.id.startsWith(id))) : [];
    // Operator 23/12 (nous_msg:ba0d3028): 340 of the 500 rows were inbox lines, so their request of 5 days before was "nowhere". A search covers every message they wrote and the answers to the matching ones.
    const earlier = q && rows[0] ? await repository.listOperatorMessages(owner, { before: rows[0].id, limit: Number.MAX_SAFE_INTEGER }) : [];
    await warmFolds(earlier.map((message) => message.content));
    const asked = rankByWords(earlier, (message) => message.content, q ?? "").map(({ doc }) => doc);
    const replies = asked.length ? await repository.listReplies(owner, asked.map((message) => message.id), earlier.at(-1)!.createdAt) : [];
    const known = new Set(rows.map((row) => row.id));
    // The earlier ones go last: rows[0] stays the start of the part that was read.
    return [...(await Promise.all(refs.map((ref) => repository.getMessage(owner, ref.id)))).flatMap((message) => message ?? []), ...rows, ...asked, ...replies.filter((reply) => !known.has(reply.id))];
  };
}

export function conversationHandler(deps: Pick<NousToolDeps, "listConversation">) {
  return {
    async space_conversation(args: z.infer<(typeof schemas)["space_conversation"]>, ctx: NousToolContext): Promise<NousToolOutcome> {
      if (!deps.listConversation) return { ok: false, display: "The dialogue is unavailable", result: "The dialogue is unavailable" };
      const rows = await deps.listConversation(ctx.owner, { before: args.before, q: args.q });
      const lines = historyLines(rows);
      const asked = `${args.q ? `"q": ${JSON.stringify(args.q)}, ` : ""}${args.before ? `"before": "${args.before}", ` : ""}`;
      // An answer rarely repeats the words of the request, so it follows the request it answers.
      const replyTo = new Map(rows.map((row) => [row.id, row.meta?.replyTo]));
      const answersTo = (id: string) => lines.filter((line) => { const to = replyTo.get(line.id); return Array.isArray(to) && to.includes(id); });
      const list = args.q ? [...new Set(rankByWords(lines, (line) => line.text, args.q).flatMap(({ doc }) => [doc, ...answersTo(doc.id)]))] : [...lines].reverse();
      const offset = args.offset ?? 0;
      const page: typeof lines = [];
      let used = 0;
      for (const line of list.slice(offset)) { if (page.length && used + line.text.length > NOUS_CONVERSATION_PAGE_CHARS) break; page.push(line); used += line.text.length + 2; }
      const next = offset + page.length < list.length ? `\nNext: space_conversation {${asked}"offset": ${offset + page.length}} (${list.length} in this part).` : "";
      const older = rows.length >= NOUS_CONVERSATION_ROWS ? `\nThis part reaches back to ${rows[0]!.createdAt.slice(0, 16)} UTC${args.q ? "; the operator's own messages and the answers to them were searched whole" : ""}. Older: space_conversation {${args.q ? `"q": ${JSON.stringify(args.q)}, ` : ""}"before": "${rows[0]!.id}"}.` : "";
      return { ok: true, display: args.q ? `Searched the dialogue for ${clipText(args.q, 60)}` : "Read the dialogue",
        result: page.length ? `${page.map((line) => `[${line.at.slice(0, 16)} UTC] ${line.text}`).join("\n\n")}${next}${older}` : `${args.q ? "No message matches those words." : "No messages yet."}${older}` };
    }
  };
}
