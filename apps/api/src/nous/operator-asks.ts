/**
 * Daily Nous errors 29/11 (corrections 61575688 «σου έχω ζητήσει επανειλημμένα και δεν μου έχεις απαντήσει», e1cf06a2, 42da77ca, b97894b4):
 * a message asking several things («αρχικά … δεύτερον … τρίτον», "… -- και πού …") got an answer to one part, and the operator asked the rest again.
 * The parts of one operator message, so the turn's prompt lists them and the answer covers each.
 */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
// A clause that opens with an ordinal or a question word (after "και"/"and"), or ends in ? or the Greek ; (the operator writes "??" and ";;;").
// No «ποτε»: folded, «πότε» (when) is «ποτέ» (never, 28/11 42da77ca «ποτε δεν στο ζητησα»); a when-question ends in ? anyway.
const ORDINAL = /^(?:και |and )?(?:αρχικα|πρωτον|πρωτο|δευτερον|δευτερο|τριτον|τριτο|τεταρτον|τεταρτο|επισης|first(?:ly)?|second(?:ly)?|third(?:ly)?|also)(?!\p{L})/u;
const QUESTION = /^(?:και |and )?(?:γιατι|τι|που|πως|ποιο\p{L}*|ποια|ποσ\p{L}*|why|what|where|how|when|which|who)(?!\p{L})/u;

export function operatorAsks(text: string): string[] {
  const body = text.split("[[Attachments")[0] ?? "";
  // «αρχικά … δεύτερον … τρίτον» often comes in one sentence: a later ordinal starts its own part.
  return body.split(/(?<=[?;;!.])\s+|\s+-{2,}\s+|\n+|\s+(?=(?:δε[υύ]τερ|τρ[ιί]τ|τ[εέ]ταρτ|second|third|fourth)\p{L}*(?!\p{L}))/iu).map((part) => part.trim()).filter((part) => {
    const plain = fold(part);
    return plain.length > 3 && (/[?;;]\s*$/u.test(plain) || ORDINAL.test(plain) || QUESTION.test(plain));
  });
}

/** The prompt line under an operator message that asks two things or more, or "". */
export function operatorAsksLine(text: string): string {
  const asks = operatorAsks(text);
  return asks.length < 2 ? "" : `   It asks ${asks.length} things; your answer covers each, numbered in this order: ${asks.map((ask, index) => `(${index + 1}) «${ask.length > 160 ? `${ask.slice(0, 159)}…` : ask}»`).join(" ")}`;
}

type FolderStat = (path: string) => Promise<{ folder: boolean; entries?: Array<{ name: string; folder: boolean }> }>;
/**
 * space_ask_operator refs.files with each folder replaced by the files in it (RSI 11/12: 3 of 4 FAILED asks 4–9/12 named a drafts/ or
 * submissions/ folder, and naming its files in the error did not stop it). Above refs.files' 10 (nousDecisionRefsSchema) the refs stay
 * as given, so the reader's folder error lists the files to choose from.
 */
export async function folderFiles(refs: readonly string[], stat?: FolderStat): Promise<string[]> {
  if (!stat) return [...refs];
  const files = new Set<string>();
  for (const ref of refs) {
    // format: id-prefix
    const listing = /^(?:artifact|mailrev):/.test(ref) ? null : await stat(ref).catch(() => null);
    const inside = listing?.folder ? (listing.entries ?? []).filter((entry) => !entry.folder).map((entry) => `${ref.replace(/\/+$/, "")}/${entry.name}`) : [];
    for (const file of inside.length ? inside : [ref]) files.add(file);
  }
  return files.size <= 10 ? [...files] : [...refs];
}
