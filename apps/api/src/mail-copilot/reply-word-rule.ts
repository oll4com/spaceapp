/**
 * 11/12 (mailmem:F_mSXhL2eNa5 «Replies of «όχι/ΟΧΙ/Oxi» … no reply, no review» refused the review of thread 1a2642526f0e462d, whose sender
 * asked «καλημερα σας ντορα τι ειναι αυτο»; the only «Όχι» was our footer in the quoted mail): a rule about replies saying «X» holds only
 * when the sender's own new text, quoted history stripped, says X.
 */
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const REPLY_WORDS = /(?<![\p{L}])(?:repl(?:y|ies)|answers?|απαντ\p{L}*)\s+(?:(?:of|saying|with|που\s+λ\p{L}+)\s+)?«([^»]+)»/u;

/** The reply words a rule memory is conditioned on, folded (`όχι/ΟΧΙ/Oxi` → ["οχι", "oxi"]); empty when it names none. */
export function replyWordsOf(text: string): string[] {
  const found = REPLY_WORDS.exec(fold(text));
  return found ? [...new Set(found[1]!.split("/").map((word) => word.trim()).filter(Boolean))] : [];
}

/** Whether a reply-word rule is unmet: it names reply words and the sender's new text (undefined: unread, the rule holds) says none of them. */
export function replyRuleUnmet(memoryText: string, newText: string | undefined): boolean {
  const words = replyWordsOf(memoryText);
  if (!words.length || newText === undefined) return false;
  const said = ` ${fold(newText).split(/[^\p{L}\p{N}]+/u).join(" ")} `;
  return !words.some((word) => said.includes(` ${word.split(/[^\p{L}\p{N}]+/u).join(" ")} `));
}
