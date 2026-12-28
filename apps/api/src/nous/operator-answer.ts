import type { z } from "zod";
import { needsYou, needsYouAsk, needsYouOptionById, nousDecisionOptions, NEEDS_YOU_OPTION_IDS, waitsOnOperator, type NeedsYouOptionId } from "@space/contracts";
import type { schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";

const unwired: NousToolOutcome = { ok: false, display: "Recording answers is unavailable", result: "space_record_operator_answer is not wired on this install." };
const refused = (display: string, result: string): NousToolOutcome => ({ ok: false, refused: true, display, result });

/**
 * Plan eGnPLOrIPPAU Φ1.3: the operator's words on an open decision are read by Nous, never by a word list; Nous names the option they
 * chose and the message they chose it in (a decision or, (3c), a Needs you card), and only the code decides: the operator's own message (author, owner), written after the ask.
 */
export function operatorAnswerHandler(deps: Pick<NousToolDeps, "decision" | "listConversation" | "answerDecision" | "answerCard"> & { notifications?: Pick<NousToolDeps["notifications"], "get"> },
  fullDecisionId: (owner: string, id: string, statuses: ["OPEN"]) => Promise<string>) {
  return {
    async space_record_operator_answer(args: z.infer<(typeof schemas)["space_record_operator_answer"]>, ctx: NousToolContext): Promise<NousToolOutcome> {
      if (Boolean(args.decision) === Boolean(args.card)) return refused("Name one ask", "Name either the decision or the card they answered, not both. Nothing recorded.");
      if (!deps.listConversation) return unwired;
      // Only their own words, written after the ask, answer it.
      const theirs = async (askedAt: string, id: string) => {
        const message = (await deps.listConversation!(ctx.owner, { ids: [args.operatorMessageId] })).find((row) => row.id === args.operatorMessageId);
        if (!message || message.ownerUserId !== ctx.owner || message.kind !== "OPERATOR" || message.meta.person !== true) {
          return refused("Not the operator's own message", `${args.operatorMessageId} is not a message the operator wrote (space_conversation lists theirs). Nothing recorded: only their own words answer ${id}.`);
        }
        if (Date.parse(message.createdAt) <= Date.parse(askedAt)) {
          return refused("Written before the ask", `${args.operatorMessageId} came before ${id} was asked, so it cannot answer it. Nothing recorded: wait for their answer.`);
        }
        return message;
      };
      if (args.card) {
        if (args.scope) return refused("A scope is for a decision", "A card's answer goes where its button sends it; scope belongs to a decision's no. Nothing recorded.");
        if (!deps.notifications?.get || !deps.answerCard) return unwired;
        const card = await deps.notifications.get(ctx.owner, args.card);
        if (!card || !needsYou(card)) return { ok: false, display: "No such card", result: `${args.card} is not one of your Needs you cards: space_notifications lists them.` };
        if (!waitsOnOperator(card)) return { ok: true, display: "That card was already answered", result: `${card.id} is already ${card.status.toLowerCase()}. Nothing recorded; act on its answer.` };
        const ask = needsYouAsk(card);
        const option = needsYouOptionById(ask, args.optionId as NeedsYouOptionId);
        if (!option) return refused("Not one of its answers", `${args.optionId} is not an answer of ${card.id}; its answers: ${(ask.options ?? []).map((label, index) => `${NEEDS_YOU_OPTION_IDS[index]} (${label})`).join(", ") || "none (words only: tell its pane)"}. Nothing recorded.`);
        const message = await theirs(card.createdAt, card.id);
        if ("ok" in message) return message;
        try {
          const answered = await deps.answerCard(ctx.owner, card, option);
          return { ok: true, display: `Recorded the operator's answer: ${option}`, result: `${card.id} answered "${option}" (from ${message.id}): ${answered.display}` };
        } catch (error) {
          // The button's own refusals (a code card, a copilot decision without Approve/Decline, a closed pane) say why.
          return refused("Not recorded", `${card.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (!deps.decision || !deps.answerDecision) return unwired;
      const id = await fullDecisionId(ctx.owner, args.decision!, ["OPEN"]);
      const decision = await deps.decision(ctx.owner, id);
      if (!decision) return { ok: false, display: "No such decision", result: `${args.decision} is not one of your decisions: space_nous_decisions lists them with their answers' ids.` };
      if (decision.status !== "OPEN") return { ok: true, display: "That decision was already closed", result: `${id} is already ${decision.status.toLowerCase()}${decision.answer ? ` ("${decision.answer}")` : ""}. Nothing recorded; act on that answer.` };
      const answers = nousDecisionOptions(decision);
      const option = answers.find((candidate) => candidate.id === args.optionId);
      if (!option) return refused("Not one of its answers", `${args.optionId} is not an answer of ${id}; its answers: ${answers.map((answer) => `${answer.id} (${answer.label})`).join(", ")}. Nothing recorded.`);
      const message = await theirs(decision.createdAt, id);
      if ("ok" in message) return message;
      if (args.scope && option.effect !== "DECLINE") return refused("A scope is for a no", `scope goes only with ${id}'s decline answer. Nothing recorded.`);
      const answered = await deps.answerDecision(ctx.owner, id, { answer: "ANSWER", optionId: option.id, text: message.content.slice(0, 2_000), ...(args.scope ? { scope: args.scope } : {}) });
      return { ok: true, display: `Recorded the operator's answer: ${option.label}`,
        result: `${id} is ${answered.status.toLowerCase()} (${option.label}, from ${message.id})${answered.outcome ? `; outcome: ${answered.outcome}` : decision.action && answered.status !== "APPROVED" ? "; its action did not run" : ""}.` };
    }
  };
}
