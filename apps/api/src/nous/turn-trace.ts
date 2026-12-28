import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { GatewayRequestLog, NousTurnFacts } from "@space/contracts";
import type { Effect } from "../effects.js";
import { NOUS_STEP_LOG_DAYS } from "./step-log.js";
import { NOUS_TOOL_EFFECTS } from "./tool-effects.js";

/**
 * Plan clipboard:coWUp-NOwDb6 step 4: one turn's steps from the step log (step-log.ts), for the dock's Turn trace (ADMIN only, nous/routes.ts).
 * The log is already redacted when written; step 4γ adds the turn's LLM calls from Space Gateway's request log (`x-space-turn-id`) as `llm.call` steps.
 */
export type NousTraceStep = { at: string; step: string; ms?: number } & Record<string, unknown>;
export interface NousTurnTrace {
  turnId: string;
  turn: NousTurnFacts | null;
  steps: NousTraceStep[];
  /** The operator texts the turn answered (its `turn.prompt` answers), for Run again; null when the turn answered none. */
  text: string | null;
  /** The turn's done tools that act outside Space: Run again asks first. */
  external: string[];
  /** llmCostUsd: the sum of the gateway calls' costs, null when the gateway logged no call for the turn (older turns, Nous Cloud direct). */
  totals: { tools: number; failed: number; ms: number | null; costUsd: number | null; llmCostUsd: number | null };
}

/** Tools whose declared effects leave Space (sends, payments); one that declares none here counts too: it only adds a confirm. */
const EXTERNAL_EFFECTS: ReadonlySet<Effect> = new Set(["EXTERNAL_SEND", "PAYMENT", "PURCHASE"]);
const actsOutside = (name: string) => (NOUS_TOOL_EFFECTS as Record<string, readonly Effect[]>)[name]?.some((effect) => EXTERNAL_EFFECTS.has(effect)) ?? true;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Clock skew between the API's turn facts and the gateway's request times. */
const CALL_WINDOW_MARGIN_MS = 60_000;
// Written like a tool step: `at` is when the call ended, `ms` how long it ran.
const callStep = (turnId: string, row: GatewayRequestLog): NousTraceStep => ({ at: new Date(Date.parse(row.requestedAt) + (row.latencyMs ?? 0)).toISOString(), step: "llm.call", turnId,
  model: row.model, status: row.status, ...(row.latencyMs !== null ? { ms: row.latencyMs } : {}), provider: row.provider, inputTokens: row.inputTokens,
  cachedInputTokens: row.cachedInputTokens, cacheCreationTokens: row.cacheCreationTokens, outputTokens: row.outputTokens, costUsd: row.costUsd });

/** A turn's Space Gateway calls priced in sum (the Gateway prices routes such as zai, ovh, nvidia that report no cost to the runner); null when none was priced. */
export function turnCallsCost(rows: readonly Pick<GatewayRequestLog, "costUsd">[]): number | null {
  const priced = rows.flatMap((row) => row.costUsd === null ? [] : [row.costUsd]);
  return priced.length ? Math.round(priced.reduce((sum, cost) => sum + cost, 0) * 1_000_000) / 1_000_000 : null;
}

export function createNousTurnTrace(deps: { root: string; facts(owner: string, since: string): Promise<NousTurnFacts[]>; now?: () => number;
  /** Space Gateway's request log rows of one turn (GatewayRepository.turnRequestLogs); absent where the instance has no gateway. */
  calls?: (turnId: string, since: string, until: string) => Promise<GatewayRequestLog[]> }) {
  const now = deps.now ?? Date.now;
  async function dayLines(owner: string, day: string): Promise<NousTraceStep[]> {
    const text = await readFile(join(deps.root, encodeURIComponent(owner), `${day}.jsonl`), "utf8").catch(() => "");
    return text.split("\n").flatMap((line) => { try { return line ? [JSON.parse(line) as NousTraceStep] : []; } catch { return []; } });
  }
  return {
    /** The turns started on one UTC day, newest first (the dock pages day by day). */
    async day(owner: string, day: string): Promise<NousTurnFacts[]> {
      return (await deps.facts(owner, `${day}T00:00:00.000Z`)).filter((turn) => turn.startedAt.slice(0, 10) === day).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    },
    async trace(owner: string, turnId: string): Promise<NousTurnTrace | null> {
      const turn = (await deps.facts(owner, new Date(now() - NOUS_STEP_LOG_DAYS * 86_400_000).toISOString())).find((fact) => fact.turnId === turnId) ?? null;
      // A turn found in the facts: its start day and the next (a turn past midnight); a running one (no facts yet): yesterday and today.
      const first = turn ? Date.parse(turn.startedAt) : now() - 86_400_000;
      const lines = [...await dayLines(owner, dayOf(first)), ...await dayLines(owner, dayOf(first + 86_400_000))];
      const logged = lines.filter((line) => line.turnId === turnId);
      const until = turn ? Date.parse(turn.endedAt) + CALL_WINDOW_MARGIN_MS : now();
      // A failed gateway read leaves the step-log view as it was.
      const rows = await deps.calls?.(turnId, new Date(first - CALL_WINDOW_MARGIN_MS).toISOString(), new Date(until).toISOString()).catch(() => []) ?? [];
      const steps = [...logged, ...rows.map((row) => callStep(turnId, row))].sort((a, b) => a.at.localeCompare(b.at));
      if (!turn && steps.length === 0) return null;
      const answers = new Set(steps.flatMap((line) => line.step === "turn.prompt" && Array.isArray(line.answers) ? line.answers.map(String) : []));
      const texts = lines.filter((line) => line.step === "message" && line.kind === "OPERATOR" && answers.has(String(line.id))).map((line) => String(line.content ?? ""));
      const tools = steps.filter((line) => line.step === "tool");
      const end = steps.find((line) => line.step === "turn.end");
      return { turnId, turn, steps, text: texts.length ? texts.join("\n\n") : null,
        external: [...new Set(tools.filter((line) => line.status === "DONE" && actsOutside(String(line.name))).map((line) => String(line.name)))],
        totals: { tools: tools.length, failed: tools.filter((line) => line.status === "FAILED").length,
          ms: typeof end?.ms === "number" ? end.ms : null, costUsd: turn?.costUsd ?? (typeof end?.costUsd === "number" ? end.costUsd : null),
          llmCostUsd: rows.length ? rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0) : null } };
    }
  };
}
