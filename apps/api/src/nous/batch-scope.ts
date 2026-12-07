/**
 * W50 audit (corrections: badges text-only, APK not shipped, "0 of 9 listings"): a Done or answer saying a batch is done must say "n of m done"
 * and, when n < m, what is left and with whom. Returns the first sentence that claims a batch done without that, or null.
 */
const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").replace(/[*_`]/g, "").toLowerCase();
// "n/m" counts only before a done word, so a date such as 7/12 is no count.
const COUNTED = /(?<![\d./])(\d{1,3})(?: (?:of|out of|απο) (\d{1,3})(?![\d.])|\/(\d{1,3}) (?=done|ready|live|ετοιμ|εγιν))/gu;
const LEFT = /\b(?:left|remain\w*|rest|pending|still|not yet|waits?|waiting)\b|(?<!\p{L})(?:λειπ\p{L}*|μεν(?:ει|ουν)|απομεν\p{L}*|εκκρεμ\p{L}*|ακομα|υπολοιπ\p{L}*|περιμεν\p{L}*)(?!\p{L})/u;
const DONE = /\b(?:done|finished|complete[d]?|shipped|published|deployed|live|uploaded|posted|fixed)\b|(?<!\p{L})(?:εγιν\p{L}*|ολοκληρωθ\p{L}*|ολοκληρωσ\p{L}*|τελειωσ\p{L}*|ανεβηκ\p{L}*|δημοσιευτ\p{L}*|διορθωθ\p{L}*)(?!\p{L})/u;
const UNIT = /^(?:h|hrs?|hours?|min\w*|sec\w*|ms|days?|weeks?|months?|years?|tokens?|[kmg]b|ωρ\p{L}*|λεπτ\p{L}*|μερ\p{L}*|εβδομαδ\p{L}*|μην\p{L}*|δευτερολ\p{L}*)$/u;
const BATCH = /\b(?:all|both)\b|(?<!\p{L})(?:ολ(?:α|ες|οι|ους|ων)|και τα δυο)(?!\p{L})/u;
const NEGATED = /\b(?:not|no|none|never)\b|(?<!\p{L})(?:δεν|κανεν\p{L}*|ουτε)(?!\p{L})/u;
/** A count of two or more things ("9 listings", "3 badges"), not a duration, size or version. */
const counted = (plain: string) => [...plain.matchAll(/(?<![\d.:/-])(\d{1,3})(?![\d.:%])\s+(\p{L}{3,})/gu)].some((match) => Number(match[1]) >= 2 && !UNIT.test(match[2]!));

export const batchScopeClaim = (text: string): string | null => {
  const plain = fold(text);
  const counts = [...plain.matchAll(COUNTED)].map((match) => [Number(match[1]), Number(match[2] ?? match[3])] as const).filter(([, of]) => of >= 2);
  if (counts.length) return counts.some(([done, of]) => done < of) && !LEFT.test(plain) ? counts.map(([done, of]) => `${done} of ${of}`).join(", ") : null;
  return text.split(/(?<=[.!?;…])\s+|\n+/).map((sentence) => sentence.trim()).find((sentence) => {
    const line = fold(sentence);
    return !/[?;;]$/u.test(line) && DONE.test(line) && !NEGATED.test(line) && (BATCH.test(line) || counted(line));
  }) ?? null;
};

export const BATCH_SCOPE_CLAIM = {
  key: "batch-scope", find: batchScopeClaim, proof: new Set<string>(), says: "a batch of work is done", missing: "names no \"n of m done\" or what is left",
  display: "says a batch is done without \"n of m done\" and what is left",
  rule: "A batch says its count (W50 audit: badges text-only, APK not shipped, 0 of 9 listings): when a Done, outcome or answer says several things are done, "
    + "say \"n of m done\" and name what is left and with whom (a pane, the operator, a date); all of them: \"m of m done\".",
  hold: "Say \"n of m done\" and what is left (or \"m of m done\"), then call again.",
  check: "Count what is really done against what was asked: if it is all done, answer NOTHING_NEW; if not, tell the operator plainly \"n of m done\" and what is left and with whom."
};
