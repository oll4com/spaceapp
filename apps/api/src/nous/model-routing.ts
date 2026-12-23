import { providerHasPaneQuota } from "./provider-pane-quota.js";

/**
 * Operator 30/11 09:26Z (space_memory:35037339) and 22:21 BKK (space_memory:127af12f «μην δινει σοβαρες αλλαγες κώδικα σε flash 3.8 και antigravity
 * … δωσε τα σε claude»): serious code goes only to Claude Opus or GPT-6 Astra, even while Claude's 5-hour windows are spent.
 */
export const CODE_MODEL_RULE = "Code changes in any app (operator 30/11): serious code, security, architecture and Warm only on Claude Opus (Claude Code) or GPT-6 Astra (Codex), "
  + "also while Claude's 5-hour windows are spent; simple code changes may also use GPT-6 Sol; never Gemini 3.8 Flash, Antigravity (Gemini 4 Neon) or Z.ai GLM for code.";

export interface TaskModel { pool: string; model: string; name: string }
const OPUS: TaskModel = { pool: "claude", model: "claude-opus-5-5", name: "Claude Opus 5.5" };
const SONNET: TaskModel = { pool: "claude", model: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" };
const ASTRA: TaskModel = { pool: "codex", model: "gpt-6-astra", name: "GPT-6 Astra" };
const SOL: TaskModel = { pool: "codex", model: "gpt-6-sol", name: "GPT-6 Sol" };
const NEON: TaskModel = { pool: "gemini", model: "gemini-4-neon", name: "Gemini 4 Neon" };

/** Plan clipboard:ctLH0WLP19Wf B4: each task class's model order before quotas; code and review hold only the operator's two code models. */
export const TASK_MODELS = {
  "code change": [OPUS, ASTRA],
  review: [OPUS, ASTRA],
  research: [NEON, SONNET, SOL],
  "browser/ops": [SONNET, SOL, NEON],
  "light reply": [NEON, SOL, SONNET]
} as const satisfies Record<string, readonly TaskModel[]>;
export type NousTaskClass = keyof typeof TASK_MODELS;

/** The pool fields read here, and tokens.ts nousProviderAdvice's avoid list: no import of tokens.ts, which renders this file's lines. */
interface PoolRoom { key: string; name: string; accounts: number; nowLeft: number | null; paneQuota?: boolean }
type Avoid = ReadonlyArray<{ room: PoolRoom; why: string }>;
const NO_ROOM = new Set(["no room now", "quota unknown", "no balance left"]);
const hasRoom = (room: PoolRoom | undefined, avoid: Avoid) => Boolean(room?.accounts && room.nowLeft !== null
  && providerHasPaneQuota(room) && !avoid.some((entry) => entry.room === room && NO_ROOM.has(entry.why)));

/** Each class's models on pools with room now; a pool past its week pace goes last (no Opus while Claude Max is over pace and Codex has room). */
export function taskModelOrder(rooms: PoolRoom[], avoid: Avoid): Record<NousTaskClass, TaskModel[]> {
  const paced = new Set(avoid.map((entry) => entry.room.key));
  const room = (pool: string) => rooms.find((entry) => entry.key === pool);
  return Object.fromEntries(Object.entries(TASK_MODELS).map(([task, models]) => [task,
    models.filter((model) => hasRoom(room(model.pool), avoid)).sort((a, b) => Number(paced.has(a.pool)) - Number(paced.has(b.pool)))])) as Record<NousTaskClass, TaskModel[]>;
}

/** The provider advice's model line: per task class the models in order, or that the task waits for a reset (never a weaker code model). */
export function renderTaskModels(rooms: PoolRoom[], avoid: Avoid): string {
  const order = taskModelOrder(rooms, avoid);
  return `Model per task (live quota; first with room): ${(Object.keys(order) as NousTaskClass[]).map((task) =>
    `${task} → ${order[task].map((model) => `${model.name} (${model.model})`).join(", ") || "none has room: waits for a reset"}`).join("; ")}.`;
}

/**
 * Plan clipboard:ctLH0WLP19Wf B9: the Load push counts only code pools with real room (Claude Max, Codex). When each is spent, locked or past its
 * pace, quotas are the limit: the text says so and utilization-low is not pushed; null while one has room or no code pool has a sample.
 * Turbo outranks pace, so there only a pool with no room counts (20/12 10:01-11:41Z: Turbo pushed nothing with Claude Max 93 % left).
 */
export function quotaLimitText(rooms: PoolRoom[], avoid: Avoid, turbo = false): string | null {
  const code = rooms.filter((room) => (room.key === "claude" || room.key === "codex") && room.accounts);
  const why = code.map((room) => ({ room, why: hasRoom(room, avoid) ? (turbo ? null : avoid.find((entry) => entry.room === room)?.why ?? null) : "no room now" }));
  return code.length && why.every((entry) => entry.why)
    ? `quotas are the limit: ${why.map(({ room, why: reason }) => `${room.name} (${reason})`).join(", ")}; more panes would only stop on their usage limits` : null;
}
