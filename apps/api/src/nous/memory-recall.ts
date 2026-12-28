import { listMemoryQuerySchema, type ListMemoryQuery, type MemoryEntry } from "@space/contracts";
import { memoryWhen } from "@space/memory-graph/recency";
import { NOUS_MEMORY_PAGE } from "./tool-guards.js";

/**
 * Technical bound (model context): the entry texts one recall answer carries whole; the page's other matches are listed by id and title,
 * and a recall of that id reads one whole. Until 22/12 all 25 came whole, up to the 40,000 characters of a tool answer.
 */
const RECALL_TEXT_CHARS = 8_000;

/** One page of matches, or the one entry an id names. The canonical reader answers every match: the page is cut here. */
export async function recallMemories(list: (query: ListMemoryQuery) => Promise<MemoryEntry[]>, query: string, offset: number): Promise<MemoryEntry[]> {
  if (/^[a-z_]+:[\w:-]+$/.test(query)) {
    const named = (await list(listMemoryQuerySchema.parse({}))).filter((entry) => entry.id === query);
    if (named.length) return named.slice(offset);
  }
  return (await list(listMemoryQuerySchema.parse({ q: query.slice(0, 200) }))).slice(offset, offset + NOUS_MEMORY_PAGE);
}

/** The best matches whole within the bound (the first always), then the others by id, time and title. */
export function renderRecalled(entries: ReadonlyArray<Pick<MemoryEntry, "id" | "title" | "body" | "createdAt">>): string[] {
  const name = (entry: (typeof entries)[number]) => `[${entry.id}] ${memoryWhen(entry)} "${entry.title}"`;
  let used = 0;
  const cut = entries.findIndex((entry, index) => (used += entry.body.length) > RECALL_TEXT_CHARS && index > 0);
  const rest = cut < 0 ? [] : entries.slice(cut);
  return [...entries.slice(0, entries.length - rest.length).map((entry) => `${name(entry)}\n${entry.body}`),
    ...(rest.length ? [`${rest.length} more by title (space_memory_recall {"query": "<id>"} reads one whole):\n${rest.map((entry) => `- ${name(entry)}`).join("\n")}`] : [])];
}
