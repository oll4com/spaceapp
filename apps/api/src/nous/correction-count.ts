import type { NousTurnFacts } from "@space/contracts";
import { NEEDS_YOU_ASKED_BACK_NOTE } from "../notifications/needs-you-back.js";
import { byShortId } from "./short-id.js";
import { CARD_ANSWER } from "../space-lines.js";

/** An operator message sent from a Needs you card or pane board: their answer to Nous's own question. */
/** A card with no pane and no plan sends it with no "[Room · Pane]" label (pane-board-routes.ts toNous). */
export const NOUS_CARD_ANSWER = new RegExp(`^(?:\\[[^\\]]*\\]\\s*)?${CARD_ANSWER} to\\b`);
/** A card answer answers Nous's own question, so it is never a correction; one that asks back (12/12 stage 4) says the card was unclear, and may be. */
export const cardAnswerOnly = (content: string) => NOUS_CARD_ANSWER.test(content) && !content.includes(NEEDS_YOU_ASKED_BACK_NOTE);

/**
 * 22/11 corrections ×39 (each read with the operator's words): three stored before the 20/11 burst hold (f190754841) break the persona's rule.
 * 66ac312a (16/11 13:58) and ccf452a2 (17/11 03:14) repeat 1a3e96a0 and 89efda83 while that work was still open; 74a2b433 (18/11 15:22) is an
 * order (move the Braintrust authenticator to the Vault), and its stale code card is charged once as 4fa67673. Only these stored rows; the hold in tools.ts covers new ones.
 * 22/11 corrections ×37 (second read): db5f61ca (17/11 03:37, «Reset password … μόνο το εμαιλ») is the third ask in 90 min for 89efda83's reset, while Dana built it.
 * 7/12 dcae3678 (08:03, «Πόσο κοστίζει αυτό που ζήτησες;; δεν με ρώτησες…») asks about the Civo IP mail the operator ordered (6/12 bc27e7ad) and approved (3e3b0e2d).
 */
const NOT_CORRECTIONS = new Set(["nous_msg:66ac312a9c12453db20081ad", "nous_msg:ccf452a2bf474536b8d4e685", "nous_msg:74a2b4338ca74e0e92394df9", "nous_msg:db5f61cafe3847b1ad5f59f6",
  "nous_msg:dcae367836ab4d32897b4da2"]);

/**
 * The score's and the scorecard's one rule for a correction (19/12: the scorecard counted 27 raw outcomes in 11-18/12 where the score counted 23).
 * Feed outcomes in turn end order; a new correction gives its first message id (full) or "(no message)", anything else null.
 */
export function correctionCounter(messages: ReadonlyArray<{ id: string; text?: string; at?: string }> = []): (outcome: NousTurnFacts["outcomes"][number]) => string | null {
  // 13/11 (5 of 37 corrections in 2 days re-marked an operator message an earlier outcome had charged): one operator message is one correction.
  const chargedMessages = new Set<string>();
  const chargedByText = new Map<string, number[]>();
  // 14/11 slice 7 (3 of 55 in 7 days, saved before or as b5d8566290 reached stable): the persona's rule tools.ts applies at outcome time,
  // for corrections already stored: an answer from a card ("[Room · Pane] My answer to …") answers Nous's own question, never a correction.
  const cardAnswers = new Set(messages.filter((message) => cardAnswerOnly(message.text ?? "")).map((message) => message.id));
  // Slice 15 (13/11 14:22 «δεν δουλεύει ούτε απο εκεί!!!…» and 10/11 04:37 sent twice seconds apart, each given its own outcome): a message
  // with the same text as a charged one sent within DOUBLE_SEND_MS is the same send, so the same correction. Technical bound: a double send
  // lands in seconds; the same words minutes later are a new complaint (repeats covers those).
  const DOUBLE_SEND_MS = 60_000;
  const sent = new Map(messages.map((message) => [message.id, { text: (message.text ?? "").replace(/\s+/g, " ").trim().toLowerCase(), at: Date.parse(message.at ?? "") }]));
  const doubleSend = (id: string) => {
    const one = sent.get(id);
    if (!one?.text) return false;
    const times = chargedByText.get(one.text);
    return Boolean(times?.some((at) => Math.abs(at - one.at) <= DOUBLE_SEND_MS));
  };
  // Daily Nous errors 28/11 (nous_msg:bb0df550 charged twice): an outcome naming a message by its short id is that message.
  const messageRefs = [...sent.keys()].map((id) => ({ id }));
  const fullId = (id: string) => sent.has(id) ? id : byShortId(messageRefs, id)?.id ?? id;
  return (outcome) => {
    const ids = (outcome.messageIds ?? []).map(fullId);
    if (!outcome.correction || (ids.length && ids.every((id) => chargedMessages.has(id) || cardAnswers.has(id) || doubleSend(id) || NOT_CORRECTIONS.has(id)))) return null;
    // 14/11 (intratrade ×2, Nous provider ×3, load ×5, appointment links ×4 in 7 days): a complaint again about a mistake already charged is that one correction.
    // shortcut: "not yet reported fixed" is Nous's word; compare with the Done record's time if repeats get misused.
    const repeat = !!outcome.repeats && chargedMessages.has(fullId(outcome.repeats));
    ids.forEach((id) => {
      if (chargedMessages.has(id)) return;
      chargedMessages.add(id);
      const info = sent.get(id);
      if (info?.text) {
        const list = chargedByText.get(info.text);
        if (list) list.push(info.at); else chargedByText.set(info.text, [info.at]);
      }
    });
    return repeat ? null : ids[0] ?? "(no message)";
  };
}
