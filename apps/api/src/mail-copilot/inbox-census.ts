// The agents' report words (5/12 pane reports): "0 left for you", "1 kept for you", "Kept for you: 1 ...", "Nothing kept in the inbox",
// «0 έμειναν για σένα», «1 κρατήθηκε για εσάς». Checked against Gmail's INBOX count (nous_msg:66a235d1).
const COUNT_BEFORE = /(\d+)\s+(?:(?:items?|threads?|mails?|conversations?)\s+)?(?:(?:left|kept|remain(?:s|ing|ed)?|stay(?:s|ed)?)(?:\s+in the inbox(?:\s+for you)?|\s+for you)|still in the inbox)\b|(\d+)\s+(?:έμειν\p{L}*|κρατήθηκ\p{L}*|μέν\p{L}*)\s+για\s+(?:σένα|εσάς)/iu;
const COUNT_AFTER = /(?:left|kept)\s+(?:in the inbox\s+)?for you:\s*(\d+)/i;
const NOTHING = /\b(?:nothing|none|no (?:mail|threads?|items?))\s+(?:was\s+)?(?:left|kept|remains?)\b|\bδεν έμειν\p{L}*/iu;
// 6/12: «Εισερχόμενα τώρα … (37 σύνολο)» went unjudged; \b never matches before a Greek letter, so the Greek word stands alone.
const INBOX_TOTAL = /(?:\bINBOX\b|Εισερχόμενα)[^\n]{0,300}?\((\d+)\s+(?:in all|total|σύνολο|συνολικά)\)/iu;

/** The number a report says is left for the operator, or null when it names none. */
export function claimedLeft(text: string): number | null {
  const before = COUNT_BEFORE.exec(text);
  const after = COUNT_AFTER.exec(text);
  const first = [before && { at: before.index, value: before[1] ?? before[2]! }, after && { at: after.index, value: after[1]! }].filter(Boolean).sort((a, b) => a!.at - b!.at)[0];
  if (first) return Number(first.value);
  if (NOTHING.test(text)) return 0;
  const total = INBOX_TOTAL.exec(text);
  return total ? Number(total[1]) : null;
}
