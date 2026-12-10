import { open, stat } from "node:fs/promises";
import { join } from "node:path";
import { SPACE_INSTALL_ROOT } from "@space/contracts";
import type { MemoryProblem } from "./memory-health.js";

/**
 * Nous's own problems for the Monitoring Copilot watch (operator 8/12: «οταν υπαρχει ενα προβλημα στο nous στο logs να περναει στο monitor copilot»).
 * Reads the Nous step log (`<root>/<owner>/<UTC day>.jsonl`, nous/step-log.ts) from where the last pass stopped: a FAILED turn or tool call
 * is a problem until NOUS_PROBLEM_WINDOW_MS after its last occurrence, and no standing tick for NOUS_STALL_MS while Nous is on is a stuck Nous.
 */
export const NOUS_PROBLEM_WINDOW_MS = 60 * 60_000;
// Ticks came at most 12 min apart on 6-8/12 (outages and API restarts included); a longer tick setting stretches it to three ticks.
export const NOUS_STALL_MS = 30 * 60_000;

type Hit = { key: string; at: number; text: string; turn: string | null };
type OwnerState = { day: string; offset: number; rest: string; lastTick: number | null; since: number; hits: Hit[] };

export interface NousLogHealthOptions {
  root: string;
  /** Nous on (its standing orders tick) and its tick interval; off, no tick is expected. */
  nous(owner: string): Promise<{ enabled: boolean; tickMinutes: number }>;
  now?: () => number;
}

const at = (ms: number) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const clip = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}…` : text;

export function createNousLogHealth(options: NousLogHealthOptions) {
  const now = options.now ?? Date.now;
  const owners = new Map<string, OwnerState>();

  function take(state: OwnerState, line: string) {
    // Only ticks and failures matter; the rest of the day's lines (tens of MB) are never parsed.
    if (!line.includes('"step":"tick"') && !line.includes('"status":"FAILED"')) return;
    let step: { at?: string; step?: string; status?: string; name?: string; error?: unknown; result?: unknown; turnId?: string };
    try { step = JSON.parse(line); } catch { return; }
    const time = Date.parse(step.at ?? "");
    if (!Number.isFinite(time)) return;
    if (step.step === "tick") { state.lastTick = Math.max(state.lastTick ?? 0, time); return; }
    if (step.status !== "FAILED" || (step.step !== "turn.end" && step.step !== "tool")) return;
    const key = step.step === "tool" ? `tool:${step.name ?? "unknown"}` : "turn-failed";
    state.hits.push({ key, at: time, text: clip(String(step.step === "tool" ? step.result ?? "" : step.error ?? ""), 300), turn: step.turnId ?? null });
  }

  async function readDay(state: OwnerState, folder: string, day: string) {
    const path = join(folder, `${day}.jsonl`);
    const size = await stat(path).then((info) => info.size, (error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return 0; throw error; });
    if (size < state.offset) { state.offset = 0; state.rest = ""; }
    if (size === state.offset) return;
    const handle = await open(path, "r");
    try {
      const buffer = Buffer.alloc(size - state.offset);
      await handle.read(buffer, 0, buffer.length, state.offset);
      state.offset = size;
      const lines = (state.rest + buffer.toString("utf8")).split("\n");
      state.rest = lines.pop() ?? "";
      for (const line of lines) take(state, line);
    } finally { await handle.close(); }
  }

  return async function nousLogProblems(owner: string): Promise<MemoryProblem[]> {
    const time = now();
    const today = new Date(time).toISOString().slice(0, 10);
    const folder = join(options.root, encodeURIComponent(owner));
    const state = owners.get(owner) ?? { day: today, offset: 0, rest: "", lastTick: null, since: time, hits: [] };
    owners.set(owner, state);
    if (state.day !== today) {
      await readDay(state, folder, state.day);
      Object.assign(state, { day: today, offset: 0, rest: "" });
    }
    await readDay(state, folder, today);
    state.hits = state.hits.filter((hit) => time - hit.at < NOUS_PROBLEM_WINDOW_MS);

    const problems: MemoryProblem[] = [];
    const read = `Read it with \`node ${SPACE_INSTALL_ROOT}/scripts/space-nous-step-log.mjs --day ${today} --problems\``;
    for (const key of new Set(state.hits.map((hit) => hit.key))) {
      const hits = state.hits.filter((hit) => hit.key === key);
      const last = hits.at(-1)!;
      const what = key === "turn-failed" ? `${hits.length} Nous turn${hits.length === 1 ? "" : "s"} failed` : `Nous's ${key.slice(5)} failed ${hits.length} time${hits.length === 1 ? "" : "s"}`;
      problems.push({ key, title: `${what} in the last hour`,
        body: `Last at ${at(last.at)}${last.turn ? ` (turn ${last.turn})` : ""}: ${last.text || "no error text"}. ${read}${last.turn ? ` or \`--turn ${last.turn}\`` : ""}.` });
    }
    const nous = await options.nous(owner);
    const stallMs = Math.max(NOUS_STALL_MS, 3 * nous.tickMinutes * 60_000);
    // While off no tick is due; switched on again, the wait counts from then.
    if (!nous.enabled) state.since = time;
    const quietSince = Math.max(state.lastTick ?? 0, state.since);
    if (nous.enabled && time - quietSince >= stallMs) {
      problems.push({ key: "stalled", title: "Nous's standing orders have stopped ticking",
        body: `Nous is on, but its step log has no standing-orders tick since ${at(quietSince)}: Nous reads no pane, plan or inbox line until it ticks again. Check the Space API's journal (\`journalctl -u space-api\`, "Nous standing orders failed") and ${read.charAt(0).toLowerCase()}${read.slice(1)}.` });
    }
    return problems;
  };
}
