import { NOUS_ATTACHMENTS_END, NOUS_ATTACHMENTS_MARKER } from "@space/contracts";

/**
 * Daily Nous errors 30/11 (10 of 48 corrections in 7 days: a pane did more or less than the operator asked, working from Nous's paraphrase):
 * «δεν σου ειπα να το αφερεσει απο παντου!! … απο το api» (2ea8dcda), «δεν σου είπα να τα σβήσεις … απλά να είναι ανενεργά» (0a791b24),
 * «Γιατί έκανες περικοπές χωρίς να σου το ζητήσω» (f45373c7), «Γιατί έβαλες τέτοιο περιορισμό χωρίς να σου πω;» (a9f5388f).
 * A brief that cites an operator message by id carries that message's own words to the pane, once.
 */
/** room-agent-tools.ts send_to_pane's text bound: a longer prompt is refused as invalid arguments. */
const PANE_TEXT_MAX = 20_000;
const CITED = /nous_msg:([0-9a-f]{8,24})/g;
/** The message with each attachments block replaced by a note; a block without its end runs to the end. */
const withoutFiles = (content: string) => content.split(NOUS_ATTACHMENTS_MARKER)
  .map((part, index) => index ? ` (attachments are in Nous's chat)${part.split(NOUS_ATTACHMENTS_END).slice(1).join(NOUS_ATTACHMENTS_END)}` : part.trimEnd()).join("");

export function withOperatorWords(text: string, messages: Array<{ id: string; kind: string; content: string }>): string {
  const cited = [...text.matchAll(CITED)].map((match) => messages.find((entry) => entry.kind === "OPERATOR" && entry.id.startsWith(`nous_msg:${match[1]}`)));
  const quoted = [...new Set(cited)].flatMap((message) => {
    const words = message && withoutFiles(message.content).trim();
    // A brief that already holds the words (Nous pasted them) gets no second copy.
    return message && words && !text.includes(words.slice(0, 80)) ? [`${message.id}:\n"""\n${words}\n"""`] : [];
  });
  if (!quoted.length) return text;
  const full = `${text}\n\nThe operator's own words this work comes from. Work from them, not only from the summary above: do what they ask, no more and no less; `
    + `anything wider, narrower, deleted or limited beyond them needs their yes first (report it as needs-decision).\n${quoted.join("\n")}`;
  // Daily Nous errors 7/12 14:06Z, 14:21Z (Cody/Hugo "invalid arguments"): the quoted words pushed a valid brief past send_to_pane's 20,000-character text bound.
  if (full.length <= PANE_TEXT_MAX) return full;
  const note = `…\n(cut at the ${PANE_TEXT_MAX.toLocaleString("en-US")}-character pane prompt bound; the whole words are ${[...new Set(cited.flatMap((message) => message ? [message.id] : []))].join(", ")} in Nous's chat)`;
  // A brief with no room left for a useful quote goes as Nous wrote it.
  return text.length + note.length + 200 < PANE_TEXT_MAX ? `${full.slice(0, PANE_TEXT_MAX - note.length)}${note}` : text;
}

/** space_send_to_pane's brief, added after its holds so the operator's words never trip them; the conversation is read only when the brief cites a message. shortcut: the calm and reopened-pane holds send the brief as written; add the words there if their briefs drift too. */
export async function operatorWordsBrief(text: string, conversation?: (ids: string[]) => Promise<Array<{ id: string; kind: string; content: string }>>): Promise<string> {
  const cited = [...text.matchAll(CITED)].map((match) => match[0]);
  return conversation && cited.length ? withOperatorWords(text, await conversation(cited).catch(() => [])) : text;
}
