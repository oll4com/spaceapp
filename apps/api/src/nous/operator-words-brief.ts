/**
 * Daily Nous errors 30/11 (10 of 48 corrections in 7 days: a pane did more or less than the operator asked, working from Nous's paraphrase):
 * «δεν σου ειπα να το αφερεσει απο παντου!! … απο το api» (2ea8dcda), «δεν σου είπα να τα σβήσεις … απλά να είναι ανενεργά» (0a791b24),
 * «Γιατί έκανες περικοπές χωρίς να σου το ζητήσω» (f45373c7), «Γιατί έβαλες τέτοιο περιορισμό χωρίς να σου πω;» (a9f5388f).
 * A brief that cites an operator message by id carries that message's own words to the pane, once.
 */
const CITED = /nous_msg:([0-9a-f]{8,24})/g;
const ATTACHMENTS = /\s*\[\[Attachments:[\s\S]*?(?:\[\[End of attachments\]\]|$)/g;

export function withOperatorWords(text: string, messages: Array<{ id: string; kind: string; content: string }>): string {
  const cited = [...text.matchAll(CITED)].map((match) => messages.find((entry) => entry.kind === "OPERATOR" && entry.id.startsWith(`nous_msg:${match[1]}`)));
  const quoted = [...new Set(cited)].flatMap((message) => {
    const words = message?.content.replace(ATTACHMENTS, " (attachments are in Nous's chat)").trim();
    // A brief that already holds the words (Nous pasted them) gets no second copy.
    return message && words && !text.includes(words.slice(0, 80)) ? [`${message.id}:\n"""\n${words}\n"""`] : [];
  });
  if (!quoted.length) return text;
  return `${text}\n\nThe operator's own words this work comes from. Work from them, not only from the summary above: do what they ask, no more and no less; `
    + `anything wider, narrower, deleted or limited beyond them needs their yes first (report it as needs-decision).\n${quoted.join("\n")}`;
}

/** space_send_to_pane's brief, added after its holds so the operator's words never trip them; the conversation is read only when the brief cites a message. shortcut: the calm and reopened-pane holds send the brief as written; add the words there if their briefs drift too. */
export async function operatorWordsBrief(text: string, conversation?: () => Promise<Array<{ id: string; kind: string; content: string }>>): Promise<string> {
  return conversation && /nous_msg:[0-9a-f]{8}/.test(text) ? withOperatorWords(text, await conversation().catch(() => [])) : text;
}
