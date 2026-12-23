import { createHash } from "node:crypto";
import { basename } from "node:path";
import { fromMarkdown } from "mdast-util-from-markdown";
import { MEMORY_TITLE } from "@space/contracts";
import type { Content, Heading, Node, RootContent } from "mdast";
import type {
  MemoryGraphEdge,
  MemoryGraphCacheRecord,
  MemoryGraphIssue,
  MemoryGraphNode,
  MemoryGraphRecord,
  MemoryGraphSnapshot,
  MemoryGraphSource
} from "./types.js";
import { positionMemoryGraphNodes } from "./layout.js";
import { memorySourceIdentityPath, monthOfMemoryFile } from "./memory-files.js";
import { analyzeMemoryGraphSemantics } from "./semantics.js";

const markerPattern = /<!--\s*space-memory:id=([a-zA-Z0-9:_-]{3,200})\s*-->/;
const markerCandidatePattern = /<!--\s*space-memory:id=[\s\S]*?-->/;
const datedHeadingPattern = /^(\d{4}-\d{2}-\d{2})(?:\s+(?:(\d{2}):(\d{2})\s+)?(EEST|EET|UTC))?(?:\s+follow-up)?\s*[-–—]\s*(.+)$/i;
// Hand-written headings: "2026-09-28 ~10:28 EEST — T", "2026-09-16 (β') — T", "2026-09-29: T",
// "2026-04-02 (T)", "2026-05-08 T", a bare "2026-02-04", or a range "2026-03-01 / 2026-03-02: T".
const looseDatedHeadingPattern = /^(\d{4}-\d{2}-\d{2})(?:\s*\/\s*\d{4}-\d{2}-\d{2})?(?:\s+~?(\d{1,2}):(\d{2})(?:\s*[-–]\s*~?\d{1,2}:\d{2})?)?(?:\s+(EEST|EET|UTC))?(?:\s*\(([^)]*)\))?(?:\s*[-–—:]\s*|\s+)?(.*)$/i;
// Collision-derived ids keep using the timestamp the original parser produced, so they stay stable.
const legacyCreatedAt = new WeakMap<MemoryGraphRecord, string>();

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function snapshotRevisionHash(input: {
  sourceHash: string;
  records: MemoryGraphRecord[];
  nodes: MemoryGraphNode[];
  edges: MemoryGraphEdge[];
  issues: MemoryGraphIssue[];
}): string {
  return sha256(JSON.stringify({
    version: 2,
    layoutVersion: 2,
    taxonomyVersion: 2,
    sourceHash: input.sourceHash,
    records: input.records.map((record) => ({
      id: record.id,
      contentHash: record.contentHash,
      lifecycleStatus: record.lifecycleStatus,
      tags: record.tags ?? [],
      topics: record.topics ?? []
    })),
    nodes: input.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      label: node.label,
      clusterId: node.clusterId ?? null,
      position: node.position
    })),
    edges: input.edges.map((edge) => ({
      id: edge.id,
      type: edge.type,
      source: edge.source,
      target: edge.target,
      origin: edge.origin ?? null,
      confidence: edge.confidence ?? null,
      evidence: edge.evidence ?? null
    })),
    issues: input.issues.map((issue) => ({
      id: issue.id,
      type: issue.type,
      severity: issue.severity,
      confidence: issue.confidence,
      recordId: issue.recordId
    }))
  }));
}

export function calculateMemoryGraphSourceHash(sources: MemoryGraphSource[]): string {
  return sha256(
    sources
      .filter((source) => !source.path.split(/[\\/]/).includes("_archive"))
      .map((source) => `${source.path}\n${sha256(source.content)}`)
      .sort()
      .join("\n")
  );
}

function textFromNode(node: RootContent | Content): string {
  if ("value" in node && typeof node.value === "string") return node.value;
  if ("children" in node) return node.children.map((child) => textFromNode(child)).join("");
  return "";
}

function nodeOffset(node: RootContent, boundary: "start" | "end", fallback: number): number {
  return node.position?.[boundary].offset ?? fallback;
}

function timestampFromHeading(value: string): { createdAt: string | null; title: string } {
  const match = datedHeadingPattern.exec(value.trim());
  if (!match) return { createdAt: null, title: value.trim() };
  const [, date, hour = "00", minute = "00", zone = "EEST", title = value] = match;
  const normalizedZone = zone.toUpperCase();
  const offset = normalizedZone === "UTC" ? "+00:00" : normalizedZone === "EET" ? "+02:00" : "+03:00";
  const parsed = new Date(`${date}T${hour}:${minute}:00${offset}`);
  return { createdAt: Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString(), title: title.trim() };
}

function looseTimestampFromHeading(value: string): { createdAt: string | null; title: string } | null {
  const match = looseDatedHeadingPattern.exec(value.trim());
  if (!match) return null;
  const [, date, hour, minute = "00", zone = "EEST", qualifier, rest] = match;
  const offset = zone.toUpperCase() === "UTC" ? "+00:00" : zone.toUpperCase() === "EET" ? "+02:00" : "+03:00";
  const parsed = new Date(`${date}T${(hour ?? "00").padStart(2, "0")}:${minute}:00${offset}`);
  const calendarDay = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || Number.isNaN(calendarDay.valueOf()) || calendarDay.toISOString().slice(0, 10) !== date) return null;
  return { createdAt: parsed.toISOString(), title: rest?.trim() || qualifier?.trim() || value.trim() };
}

function monthStartFromPath(path: string): string | null {
  const month = monthOfMemoryFile(path);
  return month ? new Date(`${month}-01T00:00:00+03:00`).toISOString() : null;
}

function normalizeTitle(value: string): string {
  return (value.startsWith(MEMORY_TITLE) ? value.slice(MEMORY_TITLE.length) : value).trim();
}

function parseMetadata(body: string): Pick<MemoryGraphRecord, "scope" | "roomId" | "provenance" | "lifecycleStatus"> {
  const scope = /original_scope=(ROOM|PROJECT|SYSTEM)\b/.exec(body)?.[1] as MemoryGraphRecord["scope"] | undefined;
  const roomId = /(?:^|[,;]\s*)room=([^,;\s]+)\b/m.exec(body)?.[1] ?? null;
  const provenance = /(?:^|[;]\s*)provenance=([^;\n]+?)(?:;\s*trace=|\.|$)/m.exec(body)?.[1]?.trim() ?? "canonical-history";
  const lifecycleStatus = /status=ARCHIVED\b/.test(body) ? "ARCHIVED" : "ACTIVE";
  return { scope: scope ?? "SYSTEM", roomId: scope === "ROOM" ? roomId : null, provenance, lifecycleStatus };
}

function addNode(nodes: Map<string, MemoryGraphNode>, node: MemoryGraphNode): void {
  if (!nodes.has(node.id)) nodes.set(node.id, node);
}

// Canonical record ids come from the marker, or from the source path, timestamp and title, so two
// distinct entries can share one id (a heading repeated in the source, or a duplicated block). The
// snapshot contract requires unique ids, so the first entry keeps its canonical id and any further
// entry is re-keyed deterministically from its content hash; an exact repeat of an already claimed
// entry is dropped.
function claimCanonicalRecord(
  record: MemoryGraphRecord,
  claimed: Map<string, Pick<MemoryGraphRecord, "id" | "contentHash">>
): MemoryGraphRecord | null {
  const existing = claimed.get(record.id);
  if (!existing) {
    claimed.set(record.id, record);
    return record;
  }
  if (existing.contentHash === record.contentHash) return null;
  const derivedId = `memory:${sha256(`${memorySourceIdentityPath(record.sourcePath)}\n${legacyCreatedAt.get(record) ?? record.createdAt}\n${record.title}\n${record.contentHash}`).slice(0, 24)}`;
  if (claimed.has(derivedId)) return null;
  const derived = { ...record, id: derivedId };
  claimed.set(derivedId, derived);
  return derived;
}

function makeEdge(
  type: MemoryGraphEdge["type"],
  source: string,
  target: string,
  metadata: Pick<MemoryGraphEdge, "origin" | "confidence" | "evidence"> = {}
): MemoryGraphEdge {
  return { id: `edge:${sha256(`${type}\n${source}\n${target}`).slice(0, 24)}`, type, source, target, ...metadata };
}

function explicitRelation(body: string, key: "supersedes" | "conflicts_with"): string | null {
  return new RegExp(`\\b${key}=([A-Za-z0-9:_-]{3,200})\\b`).exec(body)?.[1] ?? null;
}

function cacheMatchesRecord(cache: MemoryGraphCacheRecord, record: MemoryGraphRecord): boolean {
  if (cache.title.trim() !== record.title.trim() || cache.scope !== record.scope || cache.roomId !== record.roomId) return false;
  const expectedBodyLine = `- ${cache.body.trim()}`;
  return record.body.split(/\r?\n/).some((line) => line.trim() === expectedBodyLine);
}

function isMemoryBlockHeading(node: RootContent): node is Heading {
  if (node.type !== "heading") return false;
  if (node.depth === 2) return true;
  return node.depth === 3 && timestampFromHeading(textFromNode(node)).createdAt !== null;
}

const MARKDOWN_CHUNK_CHARS = 256 * 1024;
const linkDefinitionPattern = /^ {0,3}\[(?:[^\]\\]|\\.)+\]:/m;
const chunkBoundaryPattern = /^(?:#{1,6}(?:[ \t\r\n]|$)|<!--.*-->)/;
const fenceOpenPattern = /^( {0,3})(`{3,}(?=[^`]*$)|~{3,})/;
const fenceClosePattern = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?\n?$/;

function shiftPositions(node: Node, offset: number, line: number): void {
  if (node.position) {
    node.position.start = { ...node.position.start, line: node.position.start.line + line, offset: (node.position.start.offset ?? 0) + offset };
    node.position.end = { ...node.position.end, line: node.position.end.line + line, offset: (node.position.end.offset ?? 0) + offset };
  }
  if ("children" in node && Array.isArray(node.children)) for (const child of node.children as Node[]) shiftPositions(child, offset, line);
}

/**
 * The top-level blocks of a memory file, the same as `fromMarkdown(content).children`, parsed a chunk at a time: one parse of the
 * 8.6 MB November file peaked at ~850 MB and the maintenance worker (768 MB heap) died (2026-11-22). A chunk ends only before a
 * column-0 heading or one-line `<!-- -->` comment outside any fence, where a new top-level block always starts; anything this
 * scanner cannot place for sure (other html, a fence left by a less indented line, link reference definitions) parses the rest whole.
 */
export function parseTopLevelMarkdown(content: string, chunkChars = MARKDOWN_CHUNK_CHARS): RootContent[] {
  if (content.length <= chunkChars || linkDefinitionPattern.test(content)) return fromMarkdown(content).children;
  const blocks: RootContent[] = [];
  let chunkStart = 0;
  let chunkLine = 0;
  const flush = (end: number, line: number) => {
    for (const node of fromMarkdown(content.slice(chunkStart, end)).children) {
      shiftPositions(node, chunkStart, chunkLine);
      blocks.push(node);
    }
    chunkStart = end;
    chunkLine = line;
  };
  let fence: { char: string; length: number; indent: number } | null = null;
  scan: for (let lineStart = 0, line = 0; lineStart < content.length; line += 1) {
    const newline = content.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? content.length : newline + 1;
    const text = content.slice(lineStart, lineEnd);
    const indent = /^ */.exec(text)![0].length;
    if (fence) {
      const close = fenceClosePattern.exec(text);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) fence = null;
      else if (text.trim() && indent < fence.indent) break scan; // a list item's fence may have ended here, or not
    } else {
      if (lineStart - chunkStart >= chunkChars && chunkBoundaryPattern.test(text)) flush(lineStart, line);
      const open = fenceOpenPattern.exec(text);
      if (open) fence = { char: open[2]![0]!, length: open[2]!.length, indent: open[1]!.length };
      else if (/^ {0,3}</.test(text) && !/^ {0,3}<!--.*-->/.test(text)) break scan; // multi-line html ends where only the parser knows
    }
    lineStart = lineEnd;
  }
  flush(content.length, 0);
  return blocks;
}

function parseMonthlySource(source: MemoryGraphSource): { records: MemoryGraphRecord[]; sections: Array<{ id: string; label: string }>; issues: MemoryGraphIssue[] } {
  const tree = { children: parseTopLevelMarkdown(source.content) };
  const identity = memorySourceIdentityPath(source.path);
  const records: MemoryGraphRecord[] = [];
  const sections: Array<{ id: string; label: string }> = [];
  const issues: MemoryGraphIssue[] = [];
  const headingIndices: number[] = [];
  for (let i = 0; i < tree.children.length; i += 1) {
    const candidate = tree.children[i];
    if (candidate && isMemoryBlockHeading(candidate)) headingIndices.push(i);
  }

  for (let headingListIndex = 0; headingListIndex < headingIndices.length; headingListIndex += 1) {
    const index = headingIndices[headingListIndex]!;
    const node = tree.children[index]!;
    const heading = node as Heading;
    const headingText = textFromNode(heading).trim();
    const nextHeadingIndex = headingListIndex + 1 < headingIndices.length ? headingIndices[headingListIndex + 1]! : -1;
    const nextHeading = nextHeadingIndex === -1 ? null : tree.children[nextHeadingIndex];
    const nodeBeforeNextHeading = nextHeadingIndex > 0 ? tree.children[nextHeadingIndex - 1] : undefined;
    const nextMarker = nodeBeforeNextHeading?.type === "html" && markerCandidatePattern.test(nodeBeforeNextHeading.value)
      ? nodeBeforeNextHeading
      : null;
    const start = nodeOffset(node, "start", 0);
    const end = nextMarker
      ? nodeOffset(nextMarker, "start", source.content.length)
      : nextHeading
        ? nodeOffset(nextHeading, "start", source.content.length)
        : source.content.length;
    const body = source.content.slice(start, end).trim();
    const previous = tree.children[index - 1];
    const markerText = previous?.type === "html" ? previous.value : "";
    const explicitId = markerPattern.exec(markerText)?.[1] ?? markerPattern.exec(body)?.[1] ?? null;
    const invalidMarker = markerCandidatePattern.test(markerText || body) && explicitId === null;
    // Ids come from the original heading parser so existing references keep working.
    const legacy = timestampFromHeading(headingText);
    const loose = legacy.createdAt ? legacy : looseTimestampFromHeading(headingText);
    const createdAt = loose?.createdAt ?? null;
    const normalizedTitle = normalizeTitle(loose?.title ?? legacy.title);
    const fallbackId = `memory:${sha256(`${identity}\n${legacy.createdAt ?? headingText}\n${normalizeTitle(legacy.title)}`).slice(0, 24)}`;
    const recordId = explicitId ?? fallbackId;
    const sectionId = `section:${sha256(`${identity}\n${headingText}`).slice(0, 24)}`;
    const metadata = parseMetadata(body);

    sections.push({ id: sectionId, label: normalizedTitle });
    const record: MemoryGraphRecord = {
      id: recordId,
      sourcePath: source.path,
      sectionId,
      title: normalizedTitle,
      body,
      createdAt: createdAt ?? monthStartFromPath(source.path) ?? new Date(0).toISOString(),
      ...metadata,
      contentHash: sha256(body),
      sourceStart: start,
      sourceEnd: end,
      markerId: explicitId
    };
    legacyCreatedAt.set(record, legacy.createdAt ?? new Date(0).toISOString());
    records.push(record);
    if (invalidMarker) {
      issues.push({
        id: `issue:${sha256(`INVALID_MARKER\n${identity}\n${recordId}`).slice(0, 24)}`,
        type: "INVALID_MARKER",
        severity: "WARN",
        status: "OPEN",
        confidence: 1,
        recordId,
        sourcePath: source.path,
        evidence: `The marker for ${recordId} is malformed and was ignored.`
      });
    }
    if (!createdAt) {
      issues.push({
        id: `issue:${sha256(`MISSING_TIMESTAMP\n${identity}\n${headingText}`).slice(0, 24)}`,
        type: "MISSING_TIMESTAMP",
        severity: "WARN",
        status: "OPEN",
        confidence: 1,
        recordId,
        sourcePath: source.path,
        evidence: headingText.slice(0, 500)
      });
    }
  }

  return { records, sections, issues };
}

function indexSections(source: MemoryGraphSource): Array<{ id: string; label: string }> {
  const tree = fromMarkdown(source.content);
  return tree.children
    .filter((node): node is Heading => node.type === "heading" && node.depth === 2)
    .map((heading) => {
      const label = textFromNode(heading).trim();
      return { id: `section:${sha256(`${memorySourceIdentityPath(source.path)}\n${label}`).slice(0, 24)}`, label };
    });
}

/** Parse retrieval records without graph layout or pairwise semantic analysis. */
export function parseMemorySourceRecords(source: MemoryGraphSource, modifiedAt = new Date(0).toISOString()): MemoryGraphRecord[] {
  if (source.kind === "MONTHLY") {
    // Repeated headings share a fallback id; re-key later copies so recall does not hide them.
    const claimed = new Map<string, MemoryGraphRecord>();
    return parseMonthlySource(source).records.flatMap((record) => claimCanonicalRecord(record, claimed) ?? []);
  }
  const tree = fromMarkdown(source.content);
  const identity = memorySourceIdentityPath(source.path);
  let heading = basename(source.path, ".md");
  // Ids hash the legacy file name, including the default heading taken from it.
  let idHeading = basename(identity, ".md");
  const records: MemoryGraphRecord[] = [];
  for (const node of tree.children) {
    if (node.type === "heading") { heading = idHeading = textFromNode(node); continue; }
    if (node.type === "html" || node.type === "thematicBreak") continue;
    const blocks = node.type === "list" ? node.children : [node];
    for (const block of blocks) {
      const start = block.position?.start.offset ?? 0;
      const end = block.position?.end.offset ?? source.content.length;
      const body = source.content.slice(start, end).trim();
      if (!body) continue;
      const contentHash = sha256(body);
      records.push({
        id: `memory_ref:${sha256(`${identity}\n${idHeading}\n${body}`).slice(0, 24)}`,
        sourcePath: source.path, sectionId: `section:${sha256(`${identity}\n${idHeading}`).slice(0, 24)}`,
        title: `${heading}: ${textFromNode(block).slice(0, 120)}`, body,
        createdAt: modifiedAt, scope: "SYSTEM", roomId: null, provenance: source.path,
        contentHash, lifecycleStatus: "ACTIVE", sourceStart: start, sourceEnd: end, markerId: null
      });
    }
  }
  return records;
}

/** The part of a parsed monthly file a later parse may keep: its first `count` records, while the text before `end` stays the same. */
export interface MemoryParsePrefix { count: number; end: number; hash: string }

/** All but the last record: text appended to the file can still belong to that one. */
export function memoryParsePrefix(content: string, records: MemoryGraphRecord[]): MemoryParsePrefix | null {
  const end = records.at(-2)?.sourceEnd;
  if (!end || linkDefinitionPattern.test(content)) return null;
  return { count: records.length - 1, end, hash: sha256(content.slice(0, end)) };
}

/** The records after `prefix`, the same as a full parse gives them, or null when the file changed before its end (a save only appends). */
export function parseMemorySourceTail(source: MemoryGraphSource, prefix: MemoryParsePrefix, kept: Array<Pick<MemoryGraphRecord, "id" | "contentHash">>): MemoryGraphRecord[] | null {
  const tail = source.content.slice(prefix.end);
  if (source.kind !== "MONTHLY" || linkDefinitionPattern.test(tail) || sha256(source.content.slice(0, prefix.end)) !== prefix.hash) return null;
  const claimed = new Map(kept.map((record) => [record.id, record]));
  return parseMonthlySource({ ...source, content: tail }).records.flatMap((record) => {
    const own = claimCanonicalRecord(record, claimed);
    return own ? [{ ...own, sourceStart: own.sourceStart! + prefix.end, sourceEnd: own.sourceEnd! + prefix.end }] : [];
  });
}

export function buildMemoryGraphSnapshot(input: {
  sources: MemoryGraphSource[];
  generatedAt: string;
  cacheRecords?: MemoryGraphCacheRecord[];
  /** Only its layout is reused, so callers may pass just nodes and edges. */
  previousSnapshot?: Pick<MemoryGraphSnapshot, "nodes" | "edges"> | null;
}): MemoryGraphSnapshot {
  const includedSources = input.sources.filter((source) => !source.path.split(/[\\/]/).includes("_archive"));
  const records: MemoryGraphRecord[] = [];
  const issues: MemoryGraphIssue[] = [];
  const nodes = new Map<string, MemoryGraphNode>();
  const edges: MemoryGraphEdge[] = [];
  const claimedRecords = new Map<string, MemoryGraphRecord>();
  const claimedIssueIds = new Set<string>();

  for (const source of includedSources) {
    const sourceId = `source:${sha256(memorySourceIdentityPath(source.path)).slice(0, 24)}`;
    addNode(nodes, { id: sourceId, type: "SOURCE", label: basename(source.path), sourcePath: source.path, recordId: null });
    const parsed = source.kind === "MONTHLY" ? parseMonthlySource(source) : { records: [], sections: indexSections(source), issues: [] };
    const sourceRecords: MemoryGraphRecord[] = [];
    for (const record of parsed.records) {
      const claimed = claimCanonicalRecord(record, claimedRecords);
      if (claimed) sourceRecords.push(claimed);
    }
    records.push(...sourceRecords);
    for (const issue of parsed.issues) {
      if (claimedIssueIds.has(issue.id)) continue;
      claimedIssueIds.add(issue.id);
      issues.push(issue);
    }

    const seenSectionIds = new Set<string>();
    for (const section of parsed.sections) {
      const isFirstSection = !seenSectionIds.has(section.id);
      seenSectionIds.add(section.id);
      addNode(nodes, { id: section.id, type: "SECTION", label: section.label, sourcePath: source.path, recordId: null });
      if (isFirstSection) edges.push(makeEdge("CONTAINS", sourceId, section.id));
    }
    for (const record of sourceRecords) {
      addNode(nodes, { id: record.id, type: "MEMORY", label: record.title, sourcePath: source.path, recordId: record.id });
      edges.push(makeEdge("CONTAINS", record.sectionId, record.id));
      const provenanceId = `provenance:${sha256(record.provenance).slice(0, 24)}`;
      addNode(nodes, { id: provenanceId, type: "PROVENANCE", label: record.provenance, sourcePath: null, recordId: null });
      edges.push(makeEdge("DERIVED_FROM", record.id, provenanceId));
      if (record.roomId) {
        const roomNodeId = `room-node:${sha256(record.roomId).slice(0, 24)}`;
        addNode(nodes, { id: roomNodeId, type: "ROOM", label: record.roomId, sourcePath: null, recordId: null });
        edges.push(makeEdge("BELONGS_TO_ROOM", record.id, roomNodeId));
      }
    }
  }

  const semanticAnalysis = analyzeMemoryGraphSemantics(records);
  records.splice(0, records.length, ...semanticAnalysis.records);
  const recordsById = new Map(records.map((record) => [record.id, record]));
  for (const record of records) {
    for (const topic of record.topics ?? []) {
      const topicId = `topic:${sha256(topic.label.normalize("NFKC").toLowerCase()).slice(0, 24)}`;
      addNode(nodes, { id: topicId, type: "TOPIC", label: topic.label, sourcePath: null, recordId: null });
      edges.push(makeEdge("TAGGED_WITH", record.id, topicId, {
        origin: topic.origin,
        confidence: topic.confidence,
        evidence: topic.origin === "EXPLICIT_TAG"
          ? `Explicit canonical tag: ${topic.label}.`
          : `Deterministic TF-IDF topic: ${topic.label}; confidence=${topic.confidence.toFixed(3)}.`
      }));
    }
    const supersededId = explicitRelation(record.body, "supersedes");
    if (supersededId && supersededId !== record.id && recordsById.has(supersededId)) {
      edges.push(makeEdge("SUPERSEDES", record.id, supersededId));
      issues.push({
        id: `issue:${sha256(`STALE\n${supersededId}\n${record.id}`).slice(0, 24)}`,
        type: "STALE",
        severity: "WARN",
        status: "OPEN",
        confidence: 1,
        recordId: supersededId,
        sourcePath: recordsById.get(supersededId)!.sourcePath,
        evidence: `${supersededId} is explicitly superseded by ${record.id}.`
      });
    }
    const conflictedId = explicitRelation(record.body, "conflicts_with");
    if (conflictedId && conflictedId !== record.id && recordsById.has(conflictedId)) {
      edges.push(makeEdge("CONFLICTS_WITH", record.id, conflictedId));
      issues.push({
        id: `issue:${sha256(`CONFLICT\n${record.id}\n${conflictedId}`).slice(0, 24)}`,
        type: "CONFLICT",
        severity: "ERROR",
        status: "OPEN",
        confidence: 1,
        recordId: record.id,
        sourcePath: record.sourcePath,
        evidence: `${record.id} explicitly conflicts with ${conflictedId}.`
      });
    }
  }
  for (const relation of semanticAnalysis.relations) {
    edges.push(makeEdge("SEMANTICALLY_RELATED", relation.source, relation.target, {
      origin: "DETERMINISTIC_TFIDF",
      confidence: relation.confidence,
      evidence: relation.evidence
    }));
  }

  for (const cache of input.cacheRecords ?? []) {
    const cacheNodeId = `cache-node:${sha256(cache.id).slice(0, 24)}`;
    const candidates = cache.canonicalMemoryId
      ? records.filter((record) => record.id === cache.canonicalMemoryId)
      : records.filter((record) => cacheMatchesRecord(cache, record));
    const matched = candidates.length === 1 ? candidates[0]! : null;
    addNode(nodes, {
      id: cacheNodeId,
      type: "CACHE_RECORD",
      label: cache.title,
      sourcePath: null,
      recordId: matched?.id ?? null,
      cacheRecordId: cache.id,
      clusterId: "cluster:cache_record"
    });
    if (matched) {
      edges.push(makeEdge("CACHED_AS", matched.id, cacheNodeId));
    } else {
      issues.push({
        id: `issue:${sha256(`CACHE_MISMATCH\n${cache.id}\n${candidates.map((record) => record.id).sort().join("\n")}`).slice(0, 24)}`,
        type: "CACHE_MISMATCH",
        severity: "WARN",
        status: "OPEN",
        confidence: candidates.length === 0 ? 1 : 0.5,
        recordId: null,
        sourcePath: "memory_records",
        evidence: `${cache.id} has ${candidates.length} exact canonical matches and remains unlinked.`
      });
    }
  }

  const recordsByHash = new Map<string, MemoryGraphRecord[]>();
  for (const record of records) {
    const matching = recordsByHash.get(record.contentHash) ?? [];
    matching.push(record);
    recordsByHash.set(record.contentHash, matching);
  }
  for (const matching of recordsByHash.values()) {
    if (matching.length < 2) continue;
    const ordered = [...matching].sort((left, right) =>
      left.sourcePath.localeCompare(right.sourcePath) ||
      (left.sourceStart ?? 0) - (right.sourceStart ?? 0) ||
      left.id.localeCompare(right.id)
    );
    const canonical = ordered[0]!;
    for (const duplicate of ordered.slice(1)) {
      if (duplicate.id === canonical.id) continue;
      edges.push(makeEdge("DUPLICATES", duplicate.id, canonical.id));
      issues.push({
        id: `issue:${sha256(`EXACT_DUPLICATE\n${duplicate.id}\n${canonical.id}`).slice(0, 24)}`,
        type: "EXACT_DUPLICATE",
        severity: "WARN",
        status: "OPEN",
        confidence: 1,
        recordId: duplicate.id,
        sourcePath: duplicate.sourcePath,
        evidence: `${duplicate.id} exactly duplicates ${canonical.id}.`
      });
    }
  }

  const sourceHash = calculateMemoryGraphSourceHash(includedSources);
  const positionedNodes = positionMemoryGraphNodes([...nodes.values()], edges, {
    previousNodes: input.previousSnapshot?.nodes,
    previousEdges: input.previousSnapshot?.edges
  });
  const revisionHash = snapshotRevisionHash({ sourceHash, records, nodes: positionedNodes, edges, issues });
  return {
    version: 2,
    layoutVersion: 2,
    taxonomyVersion: 2,
    revisionHash,
    generatedAt: input.generatedAt,
    sourceHash,
    records,
    nodes: positionedNodes,
    edges,
    issues,
    summary: {
      sourceCount: includedSources.length,
      recordCount: records.length,
      nodeCount: positionedNodes.length,
      edgeCount: edges.length,
      issueCount: issues.length
    }
  };
}
