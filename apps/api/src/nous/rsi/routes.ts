import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { NousChangesRepository, NousEvalCasesRepository } from "@space/db";
import { sendApiError } from "../../http-errors.js";
import { NOUS_PREDICTIONS_METRIC } from "./changes.js";
import { createNousGate, NousGateUnavailable } from "./gate.js";
import { currentModuleText, NOUS_PROMPT_MODULES } from "./prompt-modules.js";
import type { ReplayRunner } from "./replay.js";

// RSI gate routes (plan clipboard:CCIzkVBIbPpG steps 4 and 8, `space-admin-action rsi-replay|rsi-gate|rsi-pass`): the one judge of a
// candidate text. ADMIN only; the operator's cases; HELD_OUT leaves as pass or fail. 503 where no model runner exists (dev), 502 when
// the model call failed: both answered with their reason (the shared handler would say only "could not be completed").

/**
 * How long one request waits for its run. A run is some hundred model calls and outlasts a client's five-minute wait for an answer:
 * past this the API answers 202 and the same request, sent again, joins the run that is still going (no model call twice).
 */
export const NOUS_RSI_WAIT_MS = 240_000;
/** A finished run nobody came back for is dropped after this. */
const RUN_KEPT_MS = 3_600_000;
type Settled = { value: unknown } | { error: unknown };

const OWNER = "user:operator";

export function registerNousRsiRoutes(app: FastifyInstance, deps: {
  cases: Pick<NousEvalCasesRepository, "list">; changes: Pick<NousChangesRepository, "add" | "list">; run: ReplayRunner | null;
  routeOptions: Record<string, unknown>; owner(request: FastifyRequest): Promise<string>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  waitMs?: number;
}): void {
  const runs = new Map<string, Promise<Settled>>();
  /** The run of this exact request: started once, joined by every repeat until one of them reads its end. Null: still running. */
  const joined = async (key: string, start: () => Promise<unknown>): Promise<Settled | null> => {
    let run = runs.get(key);
    if (!run) {
      run = start().then((value): Settled => ({ value }), (error: unknown): Settled => ({ error }));
      runs.set(key, run);
      void run.then(() => setTimeout(() => { if (runs.get(key) === run) runs.delete(key); }, RUN_KEPT_MS).unref());
    }
    let timer: NodeJS.Timeout | undefined;
    const done = await Promise.race([run, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deps.waitMs ?? NOUS_RSI_WAIT_MS); })]);
    clearTimeout(timer);
    if (done) runs.delete(key);
    return done;
  };
  const gate = createNousGate({ cases: deps.cases, run: deps.run,
    // A gate run as a ledger row: the VALIDATION misses of the current text before, of the candidate after; KEPT only when accepted.
    record: async (owner, hash, result) => { const at = new Date().toISOString(), { current, candidate } = result.validation;
      await deps.changes.add({ ownerUserId: owner, kind: "PROMPT", ref: `gate:${hash}`, cause: result.reason, metric: NOUS_PREDICTIONS_METRIC, deployedAt: at,
        before: { count: current.total - current.matched, turns: current.total }, after: { count: candidate.total - candidate.matched, turns: candidate.total },
        verdict: result.accepted ? "KEPT" : "NO_EFFECT", measuredAt: at }); } });
  const admin = async (request: FastifyRequest) => {
    await deps.owner(request);
    if (request.user?.role !== "ADMIN") throw Object.assign(new Error("The RSI gate is for administrators."), { statusCode: 403 });
  };
  const text = z.string().trim().min(1).max(100_000);
  const model = z.string().trim().min(1).max(160);
  const post = <T extends z.ZodTypeAny, R>(path: string, schema: T, call: (body: z.infer<T>) => Promise<R>) => app.post(path, deps.routeOptions, async (request, reply) => {
    await admin(request);
    const body = deps.parseBody(schema, request.body ?? {});
    const done = await joined(createHash("sha256").update(JSON.stringify([path, body])).digest("hex"), () => call(body));
    if (!done) return reply.status(202).send({ state: "RUNNING", again: "Send the same request again: it joins this run." });
    if ("value" in done) return done.value;
    return done.error instanceof NousGateUnavailable ? sendApiError(reply, 503, "RSI_GATE_UNAVAILABLE", done.error.message)
      : sendApiError(reply, 502, "RSI_REPLAY_FAILED", done.error instanceof Error ? done.error.message : String(done.error));
  });
  post("/api/nous/rsi/replay", z.object({ instructions: text, model, split: z.enum(["TRAIN", "VALIDATION"]) }).strict(),
    (body) => gate.replay(OWNER, { model: body.model, instructions: body.instructions }, body.split));
  // The baseline must be a module's live text (or seed) here: a caller-chosen weak text would let any candidate be recorded as passed.
  const liveText = (current: string) => NOUS_PROMPT_MODULES.some((module) => currentModuleText(module.id) === current);
  post("/api/nous/rsi/gate", z.object({ current: text.refine(liveText, "current must be exactly the live text (or seed while empty) of a prompt module on this instance, apps/api/src/nous/rsi/prompt-modules.ts"), candidate: text, model }).strict(), (body) => gate.judge(OWNER, body));
  // Whether the gate accepted exactly this text (sha256 of it, trimmed): what the merge queue asks before it ships a candidate.
  app.get("/api/nous/rsi/pass/:hash", deps.routeOptions, async (request) => {
    await admin(request);
    const { hash } = deps.parseQuery(z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/) }).strict(), request.params);
    return { passed: (await deps.changes.list(OWNER)).some((change) => change.kind === "PROMPT" && change.ref === `gate:${hash}` && change.verdict === "KEPT") };
  });
}
