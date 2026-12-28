import type { AgentLanguage } from "@space/contracts";

const NAMES: Record<AgentLanguage, string> = { el: "Greek", th: "Thai", en: "English" };
// Words starting in each script; Greek and Thai win ties, since their speakers write English names and terms among their words.
const SCRIPTS: Array<[AgentLanguage, RegExp]> = [["el", /(?<!\p{L})\p{Script=Greek}/gu], ["th", /(?<!\p{L})\p{Script=Thai}/gu], ["en", /(?<!\p{L})\p{Script=Latin}/gu]];

/** The script most of a text's words are in; null for a text with no words. */
export function scriptOf(text: string): AgentLanguage | null {
  const counts = SCRIPTS.map(([language, pattern]) => [language, text.match(pattern)?.length ?? 0] as const);
  const best = counts.reduce((top, next) => next[1] > top[1] ? next : top); // stable: the earlier (non-Latin) script keeps a tie
  return best[1] > 0 ? best[0] : null;
}

/** An operator turn's language: Settings → Language when chosen (it wins, operator 13/12), else the script of their latest message. */
export const expectedReplyLanguage = (chosen: AgentLanguage | null, latestMessage: string | undefined) => chosen ?? scriptOf(latestMessage ?? "");

/** Public lab 14/12 (opencode, an English question got a Greek space_reply_now): the refusal for an interim not in the operator's language, else null. */
export function replyLanguageRefusal(text: string, expected: AgentLanguage | null | undefined): string | null {
  const written = scriptOf(text);
  if (!expected || !written || written === expected) return null;
  // A Greek or Thai operator's answer often quotes English names and pane text: it is held only when it has no word in their script.
  if (expected !== "en" && (text.match(SCRIPTS.find(([language]) => language === expected)![1])?.length ?? 0) > 0) return null;
  return `Not posted: this answer is in ${NAMES[written]}. Write it in ${NAMES[expected]}, the operator's language, and send it again.`;
}
