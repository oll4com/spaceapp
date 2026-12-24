import { needsYouAsk, nousDecisionOptions, nousDecisionRunsWhen, type NousDecision, type SpaceNotification } from "@space/contracts";
import { z } from "zod";
import type { TextRead } from "../text-classifier.js";

/** One question that waits for the operator now: a Nous decision or a Needs you card. */
export type OpenQuestion = { id: string; title: string; text: string; askedAt: string };

export const openQuestionsOf = (decisions: readonly NousDecision[], cards: readonly SpaceNotification[]): OpenQuestion[] => [
  ...decisions.filter((decision) => decision.status === "OPEN" && !nousDecisionRunsWhen(decision)).map(({ id, title, body, createdAt }) => ({ id, title, text: body, askedAt: createdAt })),
  ...cards.map((card) => ({ id: card.id, title: card.title, text: [needsYouAsk(card)?.question, card.body].filter(Boolean).join("\n"), askedAt: card.createdAt }))
];

/** space_nous_decisions {status: "OPEN"}: everything that waits for the operator now, however old. */
export function openQuestionsText(decisions: readonly NousDecision[], cards: readonly SpaceNotification[]): string {
  return [`${decisions.length} open decisions and ${cards.length} Needs you cards wait for the operator now, however old:`,
    ...decisions.map((decision) => `- ${decision.id} · ${decision.category} · ${decision.createdAt.slice(0, 16)} · ${decision.title}${nousDecisionRunsWhen(decision) ? " · runs by itself, asks nothing" : ""}`
      + `\n  answers: ${nousDecisionOptions(decision).map((option) => `${option.id} (${option.label})`).join(" · ")}`),
    ...cards.map((card) => `- ${card.id} · ${card.source} · ${card.createdAt.slice(0, 16)} · ${card.title}`)].join("\n");
}

export const distinctFromSchema = z.array(z.string().regex(/^(?:nous_decision|notification):[A-Za-z0-9_-]{6,80}$/)).optional() // format: id-prefix
  .describe("Only after Space held this ask and named open or answered questions: the ones among them (nous_decision:… or notification:…) that ask something else than this one.");

const SAME_QUESTION = "The text is JSON: `asked`, a question an AI assistant is about to put to a person, and `open`, the questions already waiting for that person's answer. "
  + "Return in `same` the id of every open question that asks the person for the same decision, fact or act on the same thing, also when its title, words, language, reason, options or files differ, "
  + "so that one answer would settle both. A question on the same project, machine, account or plan that needs its own answer is not the same. Return an empty list when none is.";

/** The open questions that ask the same as `asked`; null when they could not be read. */
export async function sameQuestions(read: TextRead, asked: { title: string; text: string }, open: readonly OpenQuestion[]): Promise<OpenQuestion[] | null> {
  if (!open.length) return [];
  const answer = await read({ question: SAME_QUESTION, name: "same_question", text: JSON.stringify({ asked, open: open.map(({ id, title, text }) => ({ id, title, text })) }),
    schema: { type: "object", additionalProperties: false, required: ["same"], properties: { same: { type: "array", items: { type: "string", enum: open.map((item) => item.id) } } } },
    parse: z.object({ same: z.array(z.string()) }) }).catch(() => null);
  return answer && open.filter((item) => answer.same.includes(item.id));
}

/**
 * Operator 24/12 («να ελέγχει κάθε φορά όλες τις ερωτήσεις πριν ανοίγει νέα»; fae3dd97 asked public-host's stop/start 48 min after the open 9823b347, neither
 * with an action): every new question is compared with all the open ones, and holds on the same one until `named` has it. Unread, all of them hold it.
 */
export async function openQuestionHold(read: TextRead | undefined, asked: { title: string; text: string }, open: readonly OpenQuestion[], named: readonly (string | undefined)[]): Promise<{ display: string; text: string } | null> {
  const others = open.filter((item) => !named.includes(item.id));
  if (!read || !others.length) return null;
  const same = await sameQuestions(read, asked, others);
  if (same && !same.length) return null;
  const held = same ?? others;
  return { display: same ? `${held[0]!.id} already asks this` : `${held.length} open questions to compare first`,
    text: `${same ? "The operator already has this question open" : "Space could not compare this with the open questions, so compare them yourself"}: `
      + `${held.map((item) => `${item.id} ("${item.title.slice(0, 100)}", asked ${item.askedAt.slice(0, 16)})`).join("; ")}. If one asks this, in any words, wait for its answer; to correct or widen a decision, ask with "replaces": its id. `
      + `Only if yours needs its own answer, call again with "distinctFrom": ${JSON.stringify([...new Set([...named.filter((id) => id !== undefined), ...held.map((item) => item.id)])])}. Nothing asked.` };
}
