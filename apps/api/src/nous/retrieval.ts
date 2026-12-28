/**
 * Relevance retrieval for what Nous reads (operator 31/10 16:25 BKK «Σταμάτα να βάζεις αυθαίρετα όρια», Space Memory 1d753e68): instead of
 * "the newest N", every entry whose words match the turn's text, best first. Words are accent-folded (the operator often types without
 * accents), weighted by how rare they are among the entries, and a long entry counts its words less. An entry stays when it scores at
 * least RELATIVE_FLOOR of the best one (inclusive on purpose: the operator wants nothing relevant left out): a relevance threshold, not a count.
 */
import { NOUS_BACKGROUND_PROMPT_CHARS, NOUS_PROMPT_MAX_CHARS, type NousMessage, type NousTurnReason } from "@space/contracts";
import { quoteNote, reactionLine } from "./reactions.js";

const STOP = new Set(("the and for with that this from not are was were his him her you your have has had its but all any can will what when then than into "
  + "out who how why each one two only also more most very just been being does did done said says say instead never always before after their them they there "
  + "here which while where would should could same again every once now today told tell "
  + "και για στο στη στην στον στα στις στους απο απ με να το τα τη την της του των τον τις οι ο η ενα μια μου σου μας σας τους δεν μην θα που πως "
  + "οτι αλλα ουτε ειναι εχω εχεις εχει εγω εσυ αυτο αυτα αυτη αυτες αυτοι ολα ολες ολοι κανεις κανω κανε πολυ πιο ακομα ηδη τωρα μετα πριν οταν γιατι αν "
  + "εδω εκει ποτε παντα θελω εγινε").split(/\s+/));
const RELATIVE_FLOOR = 0.3;

// Correction nous_msg:fc7a3f15 (14/12): a Greek surname never found the same name joined in a Latin mail address, so Nous answered about another person. A joined token
// also gives its parts (camelCase, letters beside digits; the whole stays for ids), and ranking matches Greek letters as Latin (latinWords).
const LATIN: Record<string, string> = { α: "a", β: "v", γ: "g", δ: "d", ε: "e", ζ: "z", η: "i", θ: "th", ι: "i", κ: "k", λ: "l", μ: "m", ν: "n",
  ξ: "x", ο: "o", π: "p", ρ: "r", σ: "s", ς: "s", τ: "t", υ: "y", φ: "f", χ: "ch", ψ: "ps", ω: "o" };
const PARTS = /(?<=\p{Ll})(?=\p{Lu})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u;
export const foldWords = (text: string): string[] =>
  (text.normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]{3,}/gu) ?? [])
    .flatMap((token) => [token, ...token.split(PARTS).filter((part) => part.length >= 3 && part !== token)])
    .map((word) => word.toLowerCase()).filter((word) => !STOP.has(word));
// Ranking only: callers that test foldWords against Greek stems (predictions.ts) keep the Greek words.
const latinWords = (text: string) => foldWords(text).map((word) => [...word].map((letter) => LATIN[letter] ?? letter).join(""));

/** The docs whose words `query` shares, best first (ties: input order, so pass them newest first). No match, nothing. */
export function rankByWords<T>(docs: readonly T[], textOf: (doc: T) => string, query: string): Array<{ doc: T; score: number }> {
  return rankIndexed(() => indexWords(docs, textOf), query);
}

export type WordIndex<T> = Array<{ doc: T; set: Set<string>; size: number }>;
/** The docs' folded words, for a caller that ranks the same docs many times (rankIndexed). */
export const indexWords = <T>(docs: readonly T[], textOf: (doc: T) => string): WordIndex<T> =>
  docs.map((doc) => ({ doc, ...foldedOf(textOf(doc)) }));

/**
 * A text's folded words, kept by the text (CPU report 12/11): every call folded every doc again, ~350 ms of main thread for the first recall
 * after a memory save on stable's 3,900 entries and ~300 ms for each space_notes call. Technical bound (heap): once the texts kept since the
 * last turnover pass FOLDED_CHARS the older generation goes, and a text only it held is folded again when next used; results never change.
 */
const FOLDED_CHARS = 32 * 1024 * 1024;
type Folded = { set: Set<string>; size: number };
let folded = new Map<string, Folded>();
let olderFolded = new Map<string, Folded>();
let foldedChars = 0;
function foldedOf(text: string): Folded {
  const kept = folded.get(text);
  if (kept) return kept;
  const own = ownCopy(text);
  const older = olderFolded.get(text);
  // Moved, not copied, into the current generation: a text in use is never kept twice.
  if (older) olderFolded.delete(text);
  const words = older ?? (() => { const list = latinWords(own); return { set: new Set(list), size: list.length }; })();
  folded.set(own, words);
  foldedChars += own.length;
  if (foldedChars > FOLDED_CHARS) { olderFolded = folded; folded = new Map(); foldedChars = 0; }
  return words;
}

/** A string that keeps no parent alive: a V8 slice of a file or transcript would keep all of it for as long as a cache keeps the slice. */
export const ownCopy = (text: string): string => ` ${text}`.slice(1);

/** Runs `each` over the items 10 ms of main thread at a time (setImmediate between slices), for a startup build. */
export async function inSlices<T>(items: Iterable<T>, each: (item: T) => unknown): Promise<void> {
  let since = performance.now();
  for (const item of items) {
    each(item);
    if (performance.now() - since > 10) { await new Promise((resolve) => setImmediate(resolve)); since = performance.now(); }
  }
}
/** Folds the texts not kept yet in slices, so a later rank over them finds them kept (the first recall held the main thread 946 ms). */
export const warmFolds = (texts: Iterable<string>) => inSlices(texts, foldedOf);

/** rankByWords over an index built once (`index` is called only when the query has words). */
export function rankIndexed<T>(index: WordIndex<T> | (() => WordIndex<T>), query: string): Array<{ doc: T; score: number }> {
  const terms = new Set(latinWords(query));
  if (!terms.size) return [];
  const indexed = typeof index === "function" ? index() : index;
  if (!indexed.length) return [];
  const df = new Map<string, number>();
  for (const entry of indexed) for (const word of entry.set) if (terms.has(word)) df.set(word, (df.get(word) ?? 0) + 1);
  // A word most entries carry weighs little (inverse document frequency), so a rare shared word decides.
  const scored = indexed.map((entry) => ({
    doc: entry.doc,
    score: [...terms].filter((word) => entry.set.has(word))
      .reduce((sum, word) => sum + Math.log((indexed.length + 1) / df.get(word)!), 0) * Math.min(1, Math.sqrt(120 / Math.max(1, entry.size)))
  })).filter((item) => item.score > 0);
  const best = Math.max(0, ...scored.map((item) => item.score));
  return scored.filter((item) => item.score >= best * RELATIVE_FLOOR).sort((left, right) => right.score - left.score);
}

/**
 * Technical bound (model context): one retrieved section stays well inside the turn's prompt budget beside the world and the dialogue.
 * Past it the remaining entries are named, never dropped silently. 40,000 until 1/11: four such sections (facts, notes, memory, lessons) and
 * their name lists pushed an operator turn past the worker's NOUS_PROMPT_MAX_CHARS (05:45-07:33 UTC, every operator turn "Invalid prompt.").
 */
export const NOUS_RETRIEVED_SECTION_CHARS = 20_000;
/**
 * Technical bound (model context): the names of the entries past a section's budget. 1/11: 610 Space Memory matches named one by one made
 * a 77,000-character line. Past it the line gives the count left and how to read them.
 */
export const NOUS_RETRIEVED_NAMES_CHARS = 2_000;

/** "a; b; c" within NOUS_RETRIEVED_NAMES_CHARS, then "and N more". */
export function nameList(names: readonly string[], max = NOUS_RETRIEVED_NAMES_CHARS): string {
  const shown: string[] = [];
  let used = 0;
  for (const name of names) {
    if (shown.length && used + name.length + 2 > max) break;
    shown.push(name);
    used += name.length + 2;
  }
  const more = names.length - shown.length;
  return `${shown.join("; ")}${more ? `; and ${more} more` : ""}`;
}

export function fitWhole(items: ReadonlyArray<{ whole: string; name: string }>, readHow: string, max = NOUS_RETRIEVED_SECTION_CHARS): string[] {
  const out: string[] = [];
  let used = 0;
  let index = 0;
  for (; index < items.length && used + items[index]!.whole.length <= max; index += 1) { out.push(items[index]!.whole); used += items[index]!.whole.length + 1; }
  const rest = items.slice(index);
  // The first entry always goes whole, however long: a match is never only a name.
  if (!out.length && rest.length) { out.push(rest[0]!.whole); rest.shift(); }
  return rest.length ? [...out, `- ${rest.length} more match${rest.length === 1 ? "" : "es"} (${readHow}): ${nameList(rest.map((item) => item.name))}`] : out;
}

/**
 * Technical bound (model context and the worker's request): a turn's prompt. The worker's own NOUS_PROMPT_MAX_CHARS (operator 1/11 14:53 BKK:
 * 200,000 here against the worker's 150,000 made the line-boundary pass cut sections that could have left whole and named), so the request
 * body (640 KiB; Greek takes two bytes a character) and the model's context beside the system text and the tools keep their room.
 */
export const NOUS_PROMPT_BUDGET_CHARS = NOUS_PROMPT_MAX_CHARS;

const SMALLER_REASONS: ReadonlySet<string> = new Set<NousTurnReason>(["STANDING", "GOAL", "DECISION", "LANE", "OPERATOR"]);
/** A turn's prompt budget: NOUS_BACKGROUND_PROMPT_CHARS for a STANDING, GOAL, DECISION or LANE turn (operator 17/12) and an OPERATOR turn (operator 22/12: 63 of 64 compacted at 150k), else NOUS_PROMPT_BUDGET_CHARS (INBOX back to 150k after the 19/12 A/B: left/turn 3.50 vs 1.19). */
export function promptBudgetFor(reason?: string): number {
  return reason && SMALLER_REASONS.has(reason) ? NOUS_BACKGROUND_PROMPT_CHARS : NOUS_PROMPT_BUDGET_CHARS;
}
/** One retrieved section's bound scaled with the turn's real budget (a light INBOX turn's 60,000, not its reason's 150,000), so every section shrinks alike (90,000: 12,000); the rest stay named with their tool. */
export function retrievedSectionChars(reason?: string, budget = promptBudgetFor(reason)): number {
  return Math.round(NOUS_RETRIEVED_SECTION_CHARS * budget / NOUS_PROMPT_BUDGET_CHARS);
}

/**
 * One part of a turn's prompt or world: its text, how much the turn needs it (higher stays longer; null: never left out) and the tool that
 * reads it whole when it is left out.
 */
export interface PromptPart { name: string; text: string; rank: number | null; readWith?: string;
  /** A list of entries ("- " lines or "### " blocks) a turn that does not answer the operator gets only the relevant ones of (relevantParts). */
  entries?: boolean }

/**
 * The parts a turn that does not answer the operator needs (token study 1/11: INBOX and STANDING turns carried the whole world, 276,000
 * characters on average, every turn). The entries of the list parts (`entries`: goals, notifications, plans, plan activity, tasks) are
 * ranked together by the turn's words (rankByWords: rare shared words, every entry at least 0.3 of the best): a list keeps its heading and
 * its relevant entries and counts the others with the tool that reads them; a list with none gets rank -1 (fitPrompt leaves it out whole
 * and names it). Other parts are already chosen by the turn's words (notes, facts, lessons) or are the state itself (rooms): they stay.
 * No words to go by: every part stays whole.
 */
export function relevantParts(parts: readonly PromptPart[], query: string): PromptPart[] {
  const lists = parts.filter((part) => part.entries && part.rank !== null && part.text.trim());
  if (!foldWords(query).length || !lists.length) return [...parts];
  const split = new Map(lists.map((part) => {
    const chunks = part.text.split(/\n(?=- |### )/);
    const head = /^(- |### )/.test(chunks[0] ?? "") ? "" : chunks.shift()!;
    return [part, { head, items: chunks }] as const;
  }));
  const relevant = new Set(rankByWords([...split.values()].flatMap(({ items }) => items), (item) => item, query).map(({ doc }) => doc));
  return parts.map((part) => {
    const unit = split.get(part);
    if (!unit) return part;
    const kept = unit.items.filter((item) => relevant.has(item));
    if (!kept.length) return { ...part, rank: -1 };
    if (kept.length === unit.items.length) return part;
    const rest = unit.items.length - kept.length;
    return { ...part, text: [unit.head, ...kept, `- ${rest} other entr${rest === 1 ? "y" : "ies"} not about this turn: ${part.readWith ?? `space_world {"section": "${part.name}"}`}`].filter(Boolean).join("\n") };
  });
}

/**
 * The text without the paragraphs an earlier message already said (operator 9/11 12:56 BKK, «μην μου επαναλαμβάνεις»): a paragraph of 6+ words
 * whose words are at least 80% in one earlier message goes; a code block (a draft to copy) always stays. Measured on 4 days of stable answers.
 */
export function withoutSaid(text: string, earlier: readonly string[]): string {
  const said = earlier.map((message) => new Set(foldWords(message)));
  return text.split(/\n\s*\n/).filter((block) => {
    const words = new Set(foldWords(block));
    if (!block.trim() || block.includes("```") || words.size < 6) return Boolean(block.trim());
    return !said.some((set) => [...words].filter((word) => set.has(word)).length >= 0.8 * words.size);
  }).join("\n\n").trim();
}

/**
 * A box answer's text blocks (one per stretch of text between tool calls) without a block that a later block says again (box 3/12
 * nous_msg:9bcdad2f: «Καλημέρα!…» written before a tool call and again after it): the later one stays. Whole blocks only, never paragraphs
 * inside one (a list of like items stays); 80% of the larger block's words, numbers and short words too; a block with code always stays.
 */
export function withoutRepeats(blocks: readonly string[]): string[] {
  const tokens = blocks.map((block) => new Set(block.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []));
  return blocks.filter((block, index) => block.includes("```") || !tokens[index]!.size || !tokens.slice(index + 1).some((later) => {
    const own = tokens[index]!;
    return [...own].filter((word) => later.has(word)).length >= 0.8 * Math.max(own.size, later.size);
  }));
}

/** The ids a text names: records (nous_msg:, pane:, clipboard:, notification:, task:, nous_goal:, …) and merge-queue tickets. */
export const references = (text: string): string[] => text.match(/\b[a-z_]+:[A-Za-z0-9_-]{8,}|\bq-\d{8}-\d{6}-[a-z0-9]{2,12}/g) ?? [];

/** The conversation, one line a message (the prompt's "Conversation so far" and space_conversation). */
const STANDING_LINE = "Standing orders (from Space, not the operator)";
const INBOX_LINE = "Inbox (room monitor and notifications, not the operator)";
export function historyLines(messages: readonly NousMessage[]): Array<{ id: string; at: string; text: string }> {
  return messages.flatMap((message) => {
    if (message.status === "RUNNING") return [];
    const answerFiles = message.kind === "ANSWER" && Array.isArray(message.meta?.attachmentIds) && message.meta.attachmentIds.length
      ? `\n[Attachments sent with this reply: ${(message.meta.attachmentIds as string[]).join(", ")}]` : "";
    const text = message.kind === "OPERATOR" ? `Operator${quoteNote(message)}: ${message.content}`
      : message.kind === "INBOX" ? `${message.meta?.standing ? STANDING_LINE : INBOX_LINE}:\n${message.content}`
        : message.kind === "DECISION" ? message.content
          : message.kind === "ANSWER" && message.content.trim() ? `Nous: ${message.content}${answerFiles}` : "";
    const reaction = reactionLine(message);
    return [...(text ? [{ id: message.id, at: message.createdAt, text }] : []), ...(reaction ? [reaction] : [])];
  });
}

/**
 * The conversation for a turn that does not answer the operator: the message it works on, then every other message whose words match the
 * turn's text (rankByWords over the others, so the message itself does not set the bar), within NOUS_RETRIEVED_SECTION_CHARS, in time order; the others are counted and read with space_conversation. 1/11: every
 * goal, inbox and standing turn carried the last 55,000 characters of the dialogue, mostly inbox lines earlier turns had handled.
 */
export function relevantHistory(messages: readonly NousMessage[], query: string, current?: string | readonly string[], max = NOUS_RETRIEVED_SECTION_CHARS): string {
  const lines = historyLines(messages);
  const currentIds = new Set(typeof current === "string" ? [current] : current ?? []);
  // The turn's own messages (an inbox batch can be several) are kept whole, past `max` too.
  const firsts = lines.filter((line) => currentIds.has(line.id));
  // Round 2 (1/11): an earlier inbox line shares words with everything (room names, "reported", "finished"), so every turn carried 10-15
  // inbox messages it had handled; it is about this turn only when it names the same thing (a request, pane, plan, notification, ticket).
  const refs = new Set(references(query));
  const others = lines.filter((line) => !firsts.includes(line));
  const inboxIds = new Set(messages.filter((message) => message.kind === "INBOX").map((message) => message.id));
  const inbox = (line: { id: string }) => inboxIds.has(line.id);
  const order = [...firsts, ...rankByWords(others.filter((line) => !inbox(line)), (line) => line.text, query).map(({ doc }) => doc),
    ...others.filter((line) => inbox(line) && references(line.text).some((ref) => refs.has(ref)))];
  const kept: typeof lines = [];
  let used = 0;
  for (const line of order) {
    if (kept.length && !firsts.includes(line) && used + line.text.length > max) continue;
    kept.push(line);
    used += line.text.length + 2;
  }
  const rest = lines.length - kept.length;
  const shown = lines.filter((line) => kept.includes(line)).map((line) => line.text);
  return [...(shown.length ? shown : ["(nothing in the dialogue is about this turn)"]),
    ...(rest ? [`- ${rest} other message${rest === 1 ? "" : "s"} of the dialogue (not about this turn, or past ${max.toLocaleString("en-US")} characters): space_conversation {"q": …} reads them`] : [])].join("\n\n");
}

const leftLine = (part: PromptPart) => `- ${part.name} (${part.text.length} characters): ${part.readWith ?? `space_world {"section": "${part.name}"}`}`;

/**
 * The parts in their order within `budget`: when they do not fit, the lowest-ranked parts (the largest first within a rank) are left out
 * whole and named with the tool that reads each, never cut silently. Parts that never leave are kept whole up to `max` (the worker's bound);
 * only past it is the largest of them cut, and the cut is named. A turn never fails on its prompt's size.
 */
export function fitPrompt(parts: readonly PromptPart[], budget = NOUS_PROMPT_BUDGET_CHARS, max = NOUS_PROMPT_MAX_CHARS, named = budget): { text: string; left: PromptPart[] } {
  const present = parts.filter((part) => part.text.trim()).map((part) => ({ ...part }));
  const size = (part: PromptPart) => part.text.length + 2;
  const left: PromptPart[] = [];
  const note = () => left.length ? [`# Left out of this prompt (not about this turn, or past the prompt's budget of ${named.toLocaleString("en-US")} characters; read them with these tools when the turn needs them)`, ...left.map(leftLine)].join("\n") : "";
  let total = present.reduce((sum, part) => sum + size(part), 0);
  for (const part of present.filter((entry) => entry.rank !== null && entry.rank < 0)) { left.push(part); total -= size(part); }
  for (const part of present.filter((entry) => entry.rank !== null && entry.rank >= 0).sort((a, b) => a.rank! - b.rank! || b.text.length - a.text.length)) {
    if (total + note().length <= budget) break;
    left.push(part);
    total -= size(part);
  }
  // A large part leaving can free room for the smaller ones that left before it (stable 7/12: cut turns kept 130-138k of 150k).
  for (const part of [...left].reverse().filter((entry) => entry.rank! >= 0)) {
    const at = left.indexOf(part);
    left.splice(at, 1);
    if (total + size(part) + note().length <= budget) total += size(part);
    else left.splice(at, 0, part);
  }
  const kept = present.filter((part) => !left.includes(part));
  for (let over = total + note().length - max; over > 0;) {
    const largest = kept.reduce((big, part) => part.text.length > big.text.length ? part : big);
    const marker = `\n… [cut here: ${over.toLocaleString("en-US")} more characters of ${largest.name} past the prompt's technical bound of ${max.toLocaleString("en-US")}]`;
    const keep = Math.max(0, largest.text.length - over - marker.length);
    total -= largest.text.length - keep - marker.length;
    largest.text = `${largest.text.slice(0, keep)}${marker}`;
    over = total + note().length - max;
    if (keep === 0) break;
  }
  return { text: [...kept.map((part) => part.text), note()].filter(Boolean).join("\n\n"), left };
}

/** Parts of the turn's own prompt, never of the world (service.ts parts and the conversation's Standing orders inbox lines). */
const TURN_PROMPT_PARTS = ["standing orders", "your lanes", "your lane's lines", "daily self-review", "goal turn"];

/**
 * One named section of the world whole (space_world {"section"}): every section whose name holds the words, else every "## " heading inside one
 * (Muted rooms, Panes not checked), else the names there are. Step log 20/12: 105 misses, 53 of them turn-prompt parts asked of the world.
 */
export function promptSection(parts: readonly PromptPart[], name: string): string {
  const wanted = name.trim().replace(/^#+\s*/, "").toLowerCase();
  const present = parts.filter((part) => part.text.trim());
  const found = present.filter((part) => part.name.toLowerCase().includes(wanted));
  if (found.length) return found.map((part) => part.text).join("\n\n");
  const blocks = present.flatMap((part) => part.text.split(/\n(?=## )/).filter((block) => block.startsWith("## ")));
  const inner = blocks.filter((block) => block.split("\n", 1)[0]!.toLowerCase().includes(wanted));
  if (inner.length) return inner.join("\n\n");
  // No name holds the words: rank by them (step log 20/12: "Open decisions", "Standing orders section", "Your lane").
  const names = [...new Set([...present.map((part) => part.name), ...blocks.map((block) => block.split("\n", 1)[0]!)])];
  // World names first: on a tie (a shared word such as "your") the world's section wins over a turn-prompt part.
  const ranked = rankByWords([...names.map((label) => ({ label, turn: false })), ...TURN_PROMPT_PARTS.map((label) => ({ label, turn: true }))], (entry) => entry.label, wanted);
  const list = present.map((part) => part.name).join("; ");
  const close = ranked.filter((entry) => !entry.doc.turn && entry.score >= ranked[0]!.score * 0.3).map((entry) => entry.doc.label);
  const closeText = close.length ? ` Closest by its words (ask for one by its name): ${close.join("; ")}.` : "";
  if (ranked[0]?.doc.turn)
    return `"${name}" is never a section of the world: when a turn has it, it comes in that turn's prompt (its own part of that name, and Standing orders inbox lines in the conversation).${closeText} The world's sections now: ${list}.`;
  return `No section of the world is named "${name}".${closeText} Its sections now: ${list}.`;
}
