import { normalizeMemoryQuery, memoryQueryTerms, memoryTermMatcher } from "./query-normalization.js";
import { MEMORY_SOURCE, MEMORY_TITLE } from "@space/contracts";
import { memoryTextWindows } from "./excerpt.js";
import { newestOnTopicFirst } from "./recency.js";
export { normalizeMemoryQuery } from "./query-normalization.js";
/** Normalized title/body computed earlier from exactly `source`; ignored once a field no longer matches. */
export interface MemorySearchTextHint { source: [title: string, body: string]; title: string; body: string }
interface SearchDocument { id: string; title: string; body: string; provenance: string; createdAt: string; searchText?: MemorySearchTextHint }
const normalizedCache = new WeakMap<SearchDocument, { raw: string[]; title: string; body: string; text: string; passages: string[] }>();
// Save metadata (marker, Source/provenance line, created_at) and the canonical-save heading prefix
// repeat in every record, so they would match almost any query without being evidence.
const boilerplate = ["<!-- space-memory:", `- ${MEMORY_SOURCE.toLowerCase()}`, "- created_at="];
const titlePrefix = new RegExp(`^(#{1,6}\\s.*?)${MEMORY_TITLE.toLowerCase()}`);
function searchableBody(body: string): string {
  return body.split("\n").filter(line => !boilerplate.some(start => line.trim().startsWith(start)))
    .map(line => line.replace(titlePrefix, "$1")).join("\n");
}
function normalizedDocument(document: SearchDocument) {
  const raw = [document.title, document.body];
  const cached = normalizedCache.get(document);
  if (cached && cached.raw.every((value, n) => value === raw[n])) return cached;
  const hint = document.searchText;
  const reuse = hint !== undefined && hint.source[0] === document.title && hint.source[1] === document.body;
  const title = reuse ? hint.title : normalizeMemoryQuery(document.title);
  const body = searchableBody(reuse ? hint.body : normalizeMemoryQuery(document.body));
  const result = { raw, title, body, text: `${title}\n${body}`,
    passages: body.split(/\n+/).flatMap(line => memoryTextWindows(line, 640)) };
  normalizedCache.set(document, result);
  return result;
}

/** The documents holding every word of the query, not just enough of them for a partial match. */
export function wholeMemoryMatches<T extends SearchDocument>(documents: T[], query: string): T[] {
  const matchers = memoryQueryTerms(query).map(memoryTermMatcher);
  if (matchers.length < 3) return documents; // Two thirds of one or two words is all of them; reading 10,000 matches of "space" again took 1.1 s.
  return documents.filter(document => { const { text } = normalizedDocument(document); return matchers.every(matches => matches(text)); });
}

const dayMs = 24 * 60 * 60 * 1000;

/**
 * Shared ranking: every term must match (or 2/3 for natural questions, and for any query no document matches whole); rarer terms, terms in the
 * title and terms found together in one passage weigh more; newer records get a small bonus.
 */
export function searchMemoryDocuments<T extends SearchDocument>(documents: T[], query: string, limit = documents.length): T[] {
  const normalized = normalizeMemoryQuery(query.trim());
  if (!normalized) return [];
  const terms = memoryQueryTerms(query);
  if (!terms.length) return [];
  const naturalQuestion = normalized.split(/\s+/).length >= 5 && /[?;]$/.test(normalized);
  const identifiers = terms.filter(term => /\d/.test(term));
  const matchers = new Map(terms.map(term => [term, memoryTermMatcher(term)]));
  const memoryTermMatches = (text: string, term: string) => matchers.get(term)!(text);
  const partial = documents.flatMap(document => {
    const normalizedDoc = normalizedDocument(document);
    const matched = terms.filter(term => memoryTermMatches(normalizedDoc.text, term));
    if (!identifiers.every(term => matched.includes(term))) return [];
    if (matched.length < Math.min(terms.length, Math.max(2, Math.ceil(terms.length * 2 / 3)))) return [];
    return [{ document, normalizedDoc, matched }];
  });
  const whole = partial.filter(row => row.matched.length === terms.length);
  const candidates = naturalQuestion || !whole.length ? partial : whole;
  const total = Math.max(1, candidates.length);
  const weight = new Map(terms.map(term => [term,
    1 + Math.log(total / Math.max(1, candidates.filter(row => row.matched.includes(term)).length))]));
  const weigh = (list: string[]) => list.reduce((sum, term) => sum + weight.get(term)!, 0);
  const newest = candidates.reduce((max, row) => Math.max(max, Date.parse(row.document.createdAt) || 0), 0);
  const ranked = candidates.map(({ document, normalizedDoc: { title, body, passages }, matched }) => {
    const passageCoverage = passages.reduce((best, passage) =>
      Math.max(best, weigh(matched.filter(term => memoryTermMatches(passage, term)))), 0);
    const ageDays = Math.max(0, (newest - (Date.parse(document.createdAt) || 0)) / dayMs);
    const topic = weigh(matched) * 3 + weigh(matched.filter(term => memoryTermMatches(title, term))) * 2 + passageCoverage * 3;
    const score = topic + (title.includes(normalized) ? 10 : 0) + (body.includes(normalized) ? 3 : 0) + 4 * Math.pow(0.5, ageDays / 60);
    return { document, score, topic };
  }).sort((a, b) => b.score - a.score || b.document.createdAt.localeCompare(a.document.createdAt) || a.document.id.localeCompare(b.document.id));
  // The age bonus above barely moves same-day entries, so the topic's newest observation is put first here.
  return newestOnTopicFirst(ranked.map(row => ({ doc: row.document, score: row.score, topic: row.topic }))).slice(0, limit);
}
