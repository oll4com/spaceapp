import { createHash } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isNousRuleTag, MEMORY_TITLE } from "@space/contracts";
import { questionWordMatch } from "@space/db";
import { readMemoryFile } from "@space/runtime";
import { newestOnTopicFirst } from "@space/memory-graph/recency"; // not the index: the graph stays out of startup (tests/memory-graph-startup.test.ts)
import { fitWhole, indexWords, inSlices, NOUS_RETRIEVED_SECTION_CHARS, rankByWords, rankIndexed, warmFolds, type WordIndex } from "./retrieval.js";

/**
 * The operator's facts and rules, pinned in Nous's world every turn (plan clipboard:bTm-5PGrt9po U2): the Space Memory entries
 * tagged operator-rule or operator-fact, newest first, one line each. On stable Nous relayed "we have no company" although the
 * operator's company was in memory (2026-10-20): a fact Nous must recall first is a fact it forgets.
 * Read from every monthly file with a light scan (since 31/10; was the newest two): the full memory reader parses them slowly (14 s cold).
 * The same scan recalls entries for the operator's message (2026-10-24): a lexical match over titles and bodies, no model.
 * Operator 31/10 16:25 WIB («Σταμάτα να βάζεις αυθαίρετα όρια»): no "newest 25"; the facts that match the turn's words come whole.
 */
const PINNED_TAGS: ReadonlySet<string> = new Set(["operator-rule", "operator-rules", "operator-fact", "operator-facts"]);

export interface OperatorFact { id: string; date: string; title: string; body: string }
export interface MemoryEntryLite { id: string; date: string; createdAt: string; title: string; body: string; tags: string[] }

/** The live entries of canonical memory text (archived and superseded ones left out, like the memory reader does), newest first. Callers never change them. */
export function memoryEntries(text: string): MemoryEntryLite[] {
  const blocks = splitBlocks(text);
  const keys = blocks.map(blockKey);
  const parsed = blocks.map((block, n) => parsedBlocks.get(keys[n]!) ?? parseBlock(block));
  parsedBlocks = new Map(keys.map((key, n) => [key, parsed[n]!]));
  const live = parsed.filter((block): block is Exclude<ParsedBlock, false> => block !== false);
  const superseded = new Set(live.flatMap((block) => block.supersedes));
  return live.filter((block) => !superseded.has(block.entry.id)).map((block) => block.entry).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}
const splitBlocks = (text: string) => text.split(/^(?=<!-- space-memory:id=)/m);
// Each block's entry kept by a digest of the block (CPU report 12/11: a save parsed every block again, ~120-170 ms of main thread on stable's 14 MB).
// A digest, not the block: a block is a slice of the memory text and kept all of it alive (51 MB in the dev heap snapshot, 18/12). ~30 ms for 27 MB.
// false: the block is no live entry (no id or heading, or archived). Only the last text's blocks stay.
type ParsedBlock = { entry: MemoryEntryLite; supersedes: string[] } | false;
let parsedBlocks = new Map<string, ParsedBlock>();
const blockKey = (block: string) => createHash("sha1").update(block).digest("base64");
function parseBlock(block: string): ParsedBlock {
  const id = /^<!-- space-memory:id=([A-Za-z0-9:_-]{3,200}) -->/.exec(block)?.[1];
  const heading = /^## (\d{4}-\d{2}-\d{2}) - (.+)$/m.exec(block);
  if (!id || !heading || /status=ARCHIVED\b/.test(block)) return false;
  const lines = block.split("\n");
  const headingAt = lines.findIndex((line) => line.startsWith("## "));
  // The body: the entry's lines after its heading, without the metadata lines (source, created_at, tags) and the next entry's heading.
  const body = lines.slice(headingAt + 1).filter((line) => !/^\s*-\s*(?:Source:|created_at=|Tags:)/i.test(line) && !line.startsWith("<!-- "))
    .join("\n").split(/\n## /)[0]!.trim();
  const createdAt = /\bcreated_at=(\d{4}-\d{2}-\d{2}T[\d:.]+Z)/.exec(block)?.[1] ?? `${heading[1]!}T00:00:00.000Z`;
  // Its own strings (structuredClone): the entry outlives this memory text, and V8 keeps a substring as a slice that holds the whole text alive.
  return structuredClone({ entry: { id, date: heading[1]!, createdAt, title: heading[2]!.replace(MEMORY_TITLE, "").replace(/\s+/g, " ").trim().slice(0, 200), body,
    tags: [...block.matchAll(/^\s*-\s*Tags:\s*(.+)$/gim)].flatMap((match) => match[1]!.split(",").map((tag) => tag.trim()).filter(Boolean)) },
  supersedes: [...block.matchAll(/\bsupersedes=([A-Za-z0-9:_-]{3,200})\b/g)].map((match) => match[1]!) });
}

/** R11-2 (6): the operator-rule entries (tag operator-rule), with their text, newest first. */
export function operatorRules(entries: MemoryEntryLite[]): MemoryEntryLite[] {
  // An operator order (tag operator-order, e.g. 30/11 «move VMs to Civo») binds as a rule (Daily Nous errors 01/12, decision c596bec3).
  return entries.filter((entry) => entry.tags.some(isNousRuleTag));
}

/** The pinned entries of canonical memory text, newest first. */
export function operatorFacts(entries: MemoryEntryLite[]): OperatorFact[] {
  return entries.filter((entry) => entry.tags.some((tag) => PINNED_TAGS.has(tag.toLowerCase())))
    .map((entry) => ({ id: entry.id, date: entry.date, title: entry.title, body: entry.body }));
}

/**
 * Every entry that matches the text by its words (titles count twice), the topic's newest observation first (29/11), then best first; no count (operator 31/10:
 * no "top 3"). Lexical on purpose: the full reader is 14 s cold, a model call is slower.
 */
export function recallEntries(entries: MemoryEntryLite[], query: string): Array<{ id: string; title: string; body: string; createdAt: string }> {
  return newestOnTopicFirst(rankIndexed(() => recallIndexOf(entries), query)).map((entry) => ({ id: entry.id, title: entry.title, body: entry.body, createdAt: entry.createdAt }));
}
// The last entries with their folded words: parsing and folding them each recall held the API's main thread 2.7 s (stable 4/11, 12 MB, 3,000 entries).
let recallIndex: { entries: MemoryEntryLite[]; index: WordIndex<MemoryEntryLite> } | null = null;
const recallText = (entry: MemoryEntryLite) => `${entry.title} ${entry.title} ${entry.body}`;
function recallIndexOf(entries: MemoryEntryLite[]) {
  if (recallIndex?.entries !== entries) recallIndex = { entries, index: indexWords(entries, recallText) };
  return recallIndex.index;
}
/** Startup (CPU report 12/11: the first recall held the main thread 946 ms on stable): folds the entries in slices, then indexes them. */
export async function warmRecall(entries: MemoryEntryLite[]): Promise<void> {
  await warmFolds(entries.map(recallText));
  recallIndexOf(entries);
}

/** The facts that match this turn's words, whole and best first, then how many there are in all and how to find the others. */
export function renderOperatorFacts(facts: OperatorFact[], query = "", max = NOUS_RETRIEVED_SECTION_CHARS): string {
  if (!facts.length) return "";
  const matched = rankByWords(facts, (fact) => `${fact.title} ${fact.title} ${fact.body}`, query).map(({ doc }) => doc);
  const short = (fact: OperatorFact) => fact.id.replace(/^space_memory:/, "").slice(0, 8);
  return ["## Operator facts and rules (Space Memory; the operator's own words: they win over a pane, a note or your reading)",
    ...fitWhole(matched.map((fact) => ({ whole: `- [${short(fact)}] ${fact.date} ${fact.title}\n  ${fact.body.replace(/\n+/g, "\n  ")}`, name: `[${short(fact)}] ${fact.title}` })),
      "space_memory_recall reads them", max),
    `- ${facts.length} in all; ${matched.length ? "those above match this turn's words" : "none matches this turn's words"}. space_memory_recall finds any other by its words: look before you act on something the operator may have ruled on.`].join("\n");
}

/**
 * The entries of every monthly Space Memory file (the gemini_* names are compatibility symlinks and skipped), read again only when a
 * file's size or time changed: each call read all ten (16 MB on stable 14/11, 39 ms of main thread and ~68 MB of strings for the garbage
 * collector, whose pauses held the API 0.5-2.6 s) every minute, though the memory changes about every five. Only the entries are kept:
 * the text itself was the biggest string in the dev heap snapshot (51 MB, 18/12). New blocks are parsed in slices, not in one block of the main thread.
 * shortcut: a rewrite that keeps a file's size and modification time is not seen, re-read on a content hash if saves ever do that.
 */
export async function readMemoryEntries(monthlyPath: string): Promise<MemoryEntryLite[]> {
  const directory = dirname(monthlyPath);
  const names = (await readdir(directory)).filter((name) => /^space_memory_\d{4}-\d{2}\.md$/.test(name));
  const paths = [...new Set([...names, basename(monthlyPath)])].sort().map((name) => join(directory, name));
  // The stamp before the text: a save between the two is read again by the next call.
  const stamp = (await Promise.all(paths.map((path) => stat(path).then((file) => `${path} ${file.size} ${file.mtimeMs}`, () => path)))).join("\n");
  if (monthliesKept?.stamp !== stamp) {
    const text = (await Promise.all(paths.map((path) => readMemoryFile(path).catch(() => "")))).join("\n");
    await inSlices(splitBlocks(text), (block) => { const key = blockKey(block); return parsedBlocks.has(key) || parsedBlocks.set(key, parseBlock(block)); });
    monthliesKept = { stamp, entries: memoryEntries(text) };
  }
  return monthliesKept.entries;
}
let monthliesKept: { stamp: string; entries: MemoryEntryLite[] } | null = null;

/** The operator's pinned entry a copilot question shares words with; `rule` when the operator ruled it (tag operator-rule). */
export interface PinnedMemoryHit { id: string; title: string; body: string; rule: boolean }
let pinnedCache: { at: number; path: string; entries: Promise<MemoryEntryLite[]> } | null = null;
/**
 * Plan clipboard:7L5KyWp3kQsP step 3: the operator's pinned Space Memory entries holding at least two of a copilot question's own words and
 * half of them (a variant counts for its word), for the copilot's pre-ask recall. Shown, never a refusal: on 2/11 a Mail Copilot card rule
 * shared "identity" and "form" with a date-of-birth question. The monthly files (12 MB on 2/11) are scanned at most every 5 minutes.
 */
export async function pinnedMemoryFor(monthlyPath: string, question: string, at = Date.now()): Promise<PinnedMemoryHit[]> {
  if (!pinnedCache || pinnedCache.path !== monthlyPath || pinnedCache.at < at - 5 * 60_000) {
    pinnedCache = { at, path: monthlyPath, entries: readMemoryEntries(monthlyPath).then((entries) => entries.filter((entry) => entry.tags.some((tag) => PINNED_TAGS.has(tag.toLowerCase())))) };
  }
  return (await pinnedCache.entries).filter((entry) => { const match = questionWordMatch(question, `${entry.title} ${entry.body}`); return match.matched >= 2 && match.share >= 0.5; })
    .map((entry) => ({ id: entry.id, title: entry.title, body: entry.body, rule: entry.tags.some((tag) => /^operator-rules?$/i.test(tag)) }));
}

export async function readOperatorFacts(monthlyPath: string): Promise<OperatorFact[]> {
  return operatorFacts(await readMemoryEntries(monthlyPath));
}
