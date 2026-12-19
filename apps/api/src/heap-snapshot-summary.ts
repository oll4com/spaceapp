import { createReadStream } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Reads a V8 .heapsnapshot as a stream (a 1.5 GB heap gives a file far past V8's longest string) and answers its biggest classes by
 * self size and its top retainers by retained size (dominator tree, Cooper-Harvey-Kennedy, weak edges left out). No string's content
 * leaves: strings are "(string)", and an edge name that is not a plain identifier is "<key>" (PROBLEMS Π12, 18/12). A closure carries
 * `at` = its script and 1-based line:column (from the snapshot's `locations`), also in the path ("f()@file:line:col.context").
 * Runs as its own process (`node heap-snapshot-summary.{ts,js} <file> <top>`) so the parse never shares the API's heap.
 */

type Meta = { node_fields: string[]; node_types: [string[]]; edge_fields: string[]; edge_types: [string[]]; location_fields?: string[] };
export type HeapClass = { name: string; count: number; selfMb: number };
export type HeapRetainer = { name: string; type: string; retainedMb: number; selfMb: number; path: string[]; at?: string };
export type HeapSnapshotSummary = {
  nodeCount: number; edgeCount: number; totalSelfMb: number; reachableSelfMb: number;
  classes: HeapClass[]; retainers: HeapRetainer[]; top: number;
};

const MB = 2 ** 20;
const mb = (bytes: number) => Math.round((bytes / MB) * 10) / 10;
const UNSET = 0xffffffff;
// Technical bound: a retainer's path names this many dominators up from it; the next one up is a retainer of its own in the list.
const PATH_STEPS = 8;

async function readSnapshot(file: string) {
  let meta: Meta | null = null;
  let nodes = new Float64Array(0);
  let edges = new Uint32Array(0);
  const locations: number[] = [];
  const strings: string[] = [];
  let section: "header" | "nodes" | "seek-edges" | "edges" | "seek-locations" | "locations" | "seek-strings" | "strings" | "done" = "header";
  let header = "";
  let tail = "";
  let target: Float64Array | Uint32Array | number[] = nodes;
  let filled = 0;
  let number = 0;
  let inNumber = false;
  let inString = false;
  let escaped = false;
  let hasEscape = false;
  let start = 0;
  let parts: Buffer[] = [];
  const seek = (chunk: Buffer, from: number, marker: string): number => {
    const text = tail + chunk.toString("latin1", from);
    const at = text.indexOf(marker);
    if (at < 0) {
      tail = text.slice(-marker.length);
      return -1;
    }
    const end = from + at + marker.length - tail.length;
    tail = "";
    return end;
  };
  for await (const chunk of createReadStream(file, { highWaterMark: 4 * MB }) as AsyncIterable<Buffer>) {
    let i = 0;
    while (i < chunk.length && section !== "done") {
      if (section === "header") {
        header += chunk.toString("latin1", i);
        const at = header.indexOf('"nodes":[');
        if (at < 0) { i = chunk.length; continue; }
        const parsed = JSON.parse(`${header.slice(0, at).trim().replace(/,$/, "")}}`) as { snapshot: { meta: Meta; node_count: number; edge_count: number } };
        meta = parsed.snapshot.meta;
        nodes = new Float64Array(parsed.snapshot.node_count * meta.node_fields.length);
        edges = new Uint32Array(parsed.snapshot.edge_count * meta.edge_fields.length);
        i = chunk.length - (header.length - at - '"nodes":['.length);
        header = "";
        section = "nodes";
        target = nodes;
        filled = 0;
        continue;
      }
      if (section === "seek-edges" || section === "seek-locations" || section === "seek-strings") {
        const end = seek(chunk, i, `"${section.slice(5)}":[`);
        if (end < 0) { i = chunk.length; continue; }
        i = end;
        if (section === "seek-edges") { section = "edges"; target = edges; filled = 0; }
        else if (section === "seek-locations") { section = "locations"; target = locations; filled = 0; }
        else section = "strings";
        continue;
      }
      if (section === "nodes" || section === "edges" || section === "locations") {
        for (; i < chunk.length; i++) {
          const byte = chunk[i]!;
          if (byte >= 48 && byte <= 57) { number = number * 10 + byte - 48; inNumber = true; continue; }
          if (inNumber) { target[filled++] = number; number = 0; inNumber = false; }
          if (byte === 93) { i++; section = section === "nodes" ? "seek-edges" : section === "edges" ? "seek-locations" : "seek-strings"; break; }
        }
        continue;
      }
      // strings: one JSON string each; a part without a backslash needs no JSON.parse.
      for (; i < chunk.length; i++) {
        const byte = chunk[i]!;
        if (!inString) {
          if (byte === 34) { inString = true; parts = []; escaped = false; hasEscape = false; start = i + 1; }
          else if (byte === 93) { section = "done"; break; }
          continue;
        }
        if (escaped) { escaped = false; continue; }
        if (byte === 92) { escaped = true; hasEscape = true; continue; }
        if (byte === 34) {
          parts.push(chunk.subarray(start, i));
          const raw = Buffer.concat(parts).toString("utf8");
          strings.push(hasEscape ? JSON.parse(`"${raw}"`) as string : raw);
          inString = false;
        }
      }
      if (inString) { parts.push(chunk.subarray(start)); start = 0; }
    }
  }
  if (!meta || section !== "done") throw new Error("The heap snapshot ended before its strings.");
  return { meta, nodes, edges, locations, strings };
}

export async function summarizeHeapSnapshot(file: string, top: number): Promise<HeapSnapshotSummary> {
  const { meta, nodes, edges, locations, strings } = await readSnapshot(file);
  const nodeFields = meta.node_fields.length;
  const edgeFields = meta.edge_fields.length;
  const [typeAt, nameAt, sizeAt, edgeCountAt] = ["type", "name", "self_size", "edge_count"].map((field) => meta.node_fields.indexOf(field));
  const [edgeTypeAt, edgeNameAt, toAt] = ["type", "name_or_index", "to_node"].map((field) => meta.edge_fields.indexOf(field));
  const nodeTypes = meta.node_types[0];
  const edgeTypes = meta.edge_types[0];
  const weak = edgeTypes.indexOf("weak");
  const count = nodes.length / nodeFields;
  const firstEdge = new Uint32Array(count + 1);
  for (let n = 0; n < count; n++) firstEdge[n + 1] = firstEdge[n]! + nodes[n * nodeFields + edgeCountAt!]! * edgeFields;
  const type = (n: number) => nodeTypes[nodes[n * nodeFields + typeAt!]!] ?? "unknown";
  const self = (n: number) => nodes[n * nodeFields + sizeAt!]!;
  const className = (n: number) => {
    const kind = type(n);
    if (kind === "object" || kind === "native") return strings[nodes[n * nodeFields + nameAt!]!] || `(${kind})`;
    if (kind === "closure") return `${strings[nodes[n * nodeFields + nameAt!]!] || "(anonymous)"}()`;
    if (kind.endsWith("string")) return "(string)";
    return `(${kind})`;
  };

  // Postorder from the root (node 0) over strong edges, iteratively.
  const post = new Uint32Array(count).fill(UNSET);
  const order = new Uint32Array(count);
  const stack = new Uint32Array(count);
  const cursor = new Uint32Array(count);
  const seen = new Uint8Array(count);
  let reached = 0;
  let depth = 0;
  stack[depth++] = 0;
  seen[0] = 1;
  cursor[0] = firstEdge[0]!;
  while (depth > 0) {
    const n = stack[depth - 1]!;
    let pushed = false;
    while (cursor[n]! < firstEdge[n + 1]!) {
      const e = cursor[n]!;
      cursor[n] = e + edgeFields;
      if (edges[e + edgeTypeAt!] === weak) continue;
      const to = edges[e + toAt!]! / nodeFields;
      if (seen[to]) continue;
      seen[to] = 1;
      cursor[to] = firstEdge[to]!;
      stack[depth++] = to;
      pushed = true;
      break;
    }
    if (!pushed) { depth--; post[n] = reached; order[reached++] = n; }
  }
  // Strong predecessors by postorder number (CSR).
  const predStart = new Uint32Array(reached + 1);
  for (let n = 0; n < count; n++) {
    if (post[n] === UNSET) continue;
    for (let e = firstEdge[n]!; e < firstEdge[n + 1]!; e += edgeFields) {
      const to = edges[e + toAt!]! / nodeFields;
      if (edges[e + edgeTypeAt!] !== weak && post[to] !== UNSET) predStart[post[to]! + 1]!++;
    }
  }
  for (let p = 0; p < reached; p++) predStart[p + 1]! += predStart[p]!;
  const preds = new Uint32Array(predStart[reached]!);
  const fill = predStart.slice(0, reached);
  for (let n = 0; n < count; n++) {
    if (post[n] === UNSET) continue;
    for (let e = firstEdge[n]!; e < firstEdge[n + 1]!; e += edgeFields) {
      const to = edges[e + toAt!]! / nodeFields;
      if (edges[e + edgeTypeAt!] !== weak && post[to] !== UNSET) preds[fill[post[to]!]!++] = post[n]!;
    }
  }
  const root = reached - 1;
  const dom = new Uint32Array(reached).fill(UNSET);
  dom[root] = root;
  for (let changed = true; changed;) {
    changed = false;
    for (let b = root - 1; b >= 0; b--) {
      let idom = UNSET;
      for (let k = predStart[b]!; k < predStart[b + 1]!; k++) {
        let p = preds[k]!;
        if (dom[p] === UNSET) continue;
        if (idom === UNSET) { idom = p; continue; }
        let q = idom;
        while (p !== q) {
          while (p < q) p = dom[p]!;
          while (q < p) q = dom[q]!;
        }
        idom = p;
      }
      if (dom[b] !== idom) { dom[b] = idom; changed = true; }
    }
  }
  const retained = new Float64Array(reached);
  for (let p = 0; p < reached; p++) retained[p] = self(order[p]!);
  for (let p = 0; p < root; p++) if (dom[p] !== UNSET) retained[dom[p]!]! += retained[p]!;

  const classes = new Map<string, HeapClass>();
  let totalSelf = 0;
  for (let n = 0; n < count; n++) {
    const name = className(n);
    const entry = classes.get(name) ?? { name, count: 0, selfMb: 0 };
    entry.count++;
    entry.selfMb += self(n);
    classes.set(name, entry);
    totalSelf += self(n);
  }
  // locations: [object_index (offset in nodes), script_id, line, column] per function, 0-based.
  const locationFields = meta.location_fields?.length ?? 4;
  const locationOf = new Map<number, number>();
  for (let l = 0; l < locations.length; l += locationFields) locationOf.set(locations[l]! / nodeFields, l);
  const child = (from: number, name: string) => {
    for (let e = firstEdge[from]!; e < firstEdge[from + 1]!; e += edgeFields) {
      if (edgeTypes[edges[e + edgeTypeAt!]!] === "internal" && strings[edges[e + edgeNameAt!]!] === name) return edges[e + toAt!]! / nodeFields;
    }
    return -1;
  };
  // A closure's script is the name of the Script node behind closure -shared-> SharedFunctionInfo -script->; a path, not content.
  const at = (n: number) => {
    const l = locationOf.get(n);
    if (type(n) !== "closure" || l === undefined) return undefined;
    const shared = child(n, "shared");
    const script = shared < 0 ? -1 : child(shared, "script");
    const name = (script < 0 ? "" : strings[nodes[script * nodeFields + nameAt!]!] ?? "").replace(/^file:\/\//, "") || `script#${locations[l + 1]}`;
    return `${name}:${locations[l + 2]! + 1}:${locations[l + 3]! + 1}`;
  };
  const label = (n: number) => {
    const where = at(n);
    return where ? `${className(n)}@${where}` : className(n);
  };
  const edgeName = (from: number, to: number) => {
    for (let e = firstEdge[from]!; e < firstEdge[from + 1]!; e += edgeFields) {
      if (edges[e + toAt!]! / nodeFields !== to) continue;
      const kind = edgeTypes[edges[e + edgeTypeAt!]!];
      if (kind === "element" || kind === "hidden") return `[${edges[e + edgeNameAt!]}]`;
      const name = strings[edges[e + edgeNameAt!]!] ?? "";
      return /^[A-Za-z_$][\w$]{0,60}$/.test(name) ? `.${name}` : ".<key>";
    }
    return "";
  };
  // The `top` biggest by retained size, kept sorted as they are found (no sort of millions of nodes).
  const candidates: number[] = [];
  for (let p = 0; p < root; p++) {
    if (candidates.length === top && retained[p]! <= retained[candidates[top - 1]!]!) continue;
    if (dom[p] === UNSET || type(order[p]!) === "synthetic") continue;
    let at = candidates.length;
    while (at > 0 && retained[candidates[at - 1]!]! < retained[p]!) at--;
    candidates.splice(at, 0, p);
    if (candidates.length > top) candidates.pop();
  }
  const retainers = candidates.map((p) => {
    const path: string[] = [];
    for (let q = p; q !== root && path.length < PATH_STEPS;) {
      const up = dom[q]!;
      path.push(`${label(order[up]!)}${edgeName(order[up]!, order[q]!)}`);
      q = up;
    }
    const where = at(order[p]!);
    return { name: className(order[p]!), type: type(order[p]!), retainedMb: mb(retained[p]!), selfMb: mb(self(order[p]!)), path, ...(where ? { at: where } : {}) };
  });
  return {
    nodeCount: count, edgeCount: edges.length / edgeFields, totalSelfMb: mb(totalSelf), reachableSelfMb: mb(retained[root]!),
    classes: [...classes.values()].sort((a, b) => b.selfMb - a.selfMb).slice(0, top).map((entry) => ({ ...entry, selfMb: mb(entry.selfMb) })),
    retainers, top
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, top] = process.argv.slice(2);
  process.stdout.write(JSON.stringify(await summarizeHeapSnapshot(file!, Number(top) || 30)));
}
