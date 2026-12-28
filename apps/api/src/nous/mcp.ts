import { setTimeout as delay } from "node:timers/promises";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { request as httpRequest } from "node:http";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { NOUS_MCP_PATH } from "@space/contracts";
import { gatewayRequestIdHeader } from "../gateway-request-id.js";
import { CHESS_MOVE_SOCKET } from "../chess/chess-cli.js";
import type { NousAttachments } from "./attachments.js";
import { registerNousCapabilitiesRoute } from "./capabilities.js";
import type { NousService } from "./service.js";
import type { NousToolDefinition } from "./tools.js";
import { effectsMissing } from "./pane-text-effects.js";
import { NOUS_HELPER_EXCLUDED, NOUS_HELPER_PREFIX, nousSubagentTools, type NousSubagents } from "./subagents.js";
import { NOUS_CLOUD_BROWSER_TOOLS, NOUS_CLOUD_OPERATOR_TOOLS } from "./nous-cloud-operator.js";
import { NOUS_SELFTEST_TURN_PREFIX } from "./selftest.js";
import { isNousEvalTurn, nousEvalToolsEnabled } from "./eval-tools.js";
import { ROOM_AGENT_TURN_PREFIX, type RoomAgentNous } from "../room-agent-nous.js";

/**
 * Nous's tools over HTTP MCP for its headless Claude Code turn. The CLI reaches the API with the turn's token (an HMAC
 * over owner, turn and expiry, never a session), and a token works only while its turn runs. Bridge route: the API
 * skips session authentication for /api/cli/nous/, so this route verifies the token itself.
 */
export const cliNousPathPrefix = "/api/cli/nous/";
export { NOUS_MCP_PATH };

/** `deferred`: a runner without Claude Code's ToolSearch (Gemini, OpenCode, Codex, Chat) gets the short list (compactNousTools) and space_tool_schema. */
/** `tenant`: a turn run in that tenant's Nous Computer cell; its MCP calls count only through that cell's relay (x-space-cell). */
/** `lean`: a Nous Cloud operator turn, which lists only NOUS_CLOUD_OPERATOR_TOOLS (slim). */
interface NousTokenClaims { owner: string; turnId: string; expiresAt: number; deferred?: boolean; lean?: boolean; tenant?: string }
const b64 = (value: string) => Buffer.from(value, "utf8").toString("base64url");
const sign = (secret: string, payload: string) => createHmac("sha256", secret).update(`nous-mcp:${payload}`).digest("base64url");

export function signNousToken(secret: string, claims: NousTokenClaims): string {
  const payload = b64(JSON.stringify({ o: claims.owner, t: claims.turnId, e: claims.expiresAt, ...(claims.deferred ? { d: 1 } : {}), ...(claims.lean ? { l: 1 } : {}), ...(claims.tenant ? { n: claims.tenant } : {}) }));
  return `nous.${payload}.${sign(secret, payload)}`;
}

export function verifyNousToken(secret: string, token: string | undefined, now = Date.now()): NousTokenClaims | null {
  const match = /^nous\.([A-Za-z0-9_-]{10,600})\.([A-Za-z0-9_-]{43})$/.exec(token ?? "");
  if (!match) return null;
  const expected = Buffer.from(sign(secret, match[1]!));
  const given = Buffer.from(match[2]!);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const claims = JSON.parse(Buffer.from(match[1]!, "base64url").toString("utf8")) as { o?: unknown; t?: unknown; e?: unknown; d?: unknown; l?: unknown; n?: unknown };
    if (typeof claims.o !== "string" || typeof claims.t !== "string" || typeof claims.e !== "number" || claims.e < now) return null;
    if (claims.n !== undefined && typeof claims.n !== "string") return null;
    return { owner: claims.o, turnId: claims.t, expiresAt: claims.e, ...(claims.d === 1 ? { deferred: true } : {}), ...(claims.l === 1 ? { lean: true } : {}), ...(claims.n ? { tenant: claims.n } : {}) };
  } catch {
    return null;
  }
}

/**
 * Claude Code ends an MCP request at 60 s with a bare "The operation timed out." (71 calls 12-13/11, all in Space's database stalls,
 * none in the failed-call rows): a tool call still running at 55 s is answered with what happened and what to do next.
 */
export const NOUS_MCP_ANSWER_MS = 55_000;

/**
 * Plan clipboard:nsWKwUFhUFWA slice 3: the full list is ~170k chars (~45k tokens) on every request of a runner without ToolSearch. A deferred
 * turn's list keeps each description whole and only argument names, types and enums (~78k); space_tool_schema gives the rest on demand, and a
 * call with wrong arguments is refused before it acts with the shape it takes (tools.ts), so nothing runs on a guess.
 */
export const NOUS_TOOL_SCHEMA = "space_tool_schema";
const toolSchemaTool = {
  name: NOUS_TOOL_SCHEMA,
  description: "The other tools list their argument names and types only. Call this with tool names to read their full argument schemas "
    + "(field rules, formats and nested objects) before a call whose arguments you are not sure of.",
  inputSchema: { type: "object", properties: { names: { type: "array", items: { type: "string" }, minItems: 1 } }, required: ["names"] }
};

function slimSchema(schema: unknown, top: boolean): unknown {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return schema;
  const source = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of ["type", "enum", "const"]) if (key in source) out[key] = source[key];
  for (const key of ["anyOf", "oneOf"]) {
    if (!Array.isArray(source[key])) continue;
    const branches = [...new Map((source[key] as unknown[]).map((branch) => slimSchema(branch, false)).map((branch) => [JSON.stringify(branch), branch])).values()];
    if (branches.length === 1) Object.assign(out, branches[0]); else out[key] = branches;
  }
  if (source.items) out.items = slimSchema(source.items, false);
  if (top && source.properties && typeof source.properties === "object") {
    out.properties = Object.fromEntries(Object.entries(source.properties as Record<string, unknown>).map(([key, value]) => [key, slimSchema(value, false)]));
    if (source.required) out.required = source.required;
  }
  return out;
}

export function slimNousTools(tools: NousToolDefinition[]): NousToolDefinition[] {
  return [...tools.map((tool) => ({ ...tool, inputSchema: slimSchema(tool.inputSchema, true) as Record<string, unknown> })), toolSchemaTool];
}

/**
 * Token audit 2/12: the slim list was still 36.6k tokens on every request of a runner without ToolSearch (Claude Code's prefix 13.3k). A deferred
 * turn lists most tools in short (first sentence, every gate sentence, no argument fields); space_tool_schema or the first call loads one whole.
 * Listed whole: the tools of >=30% of turns (7 d to 3/12: send 57%, pane_checked 47%, followup 39%, reports 34%) and the gate itself.
 */
export const NOUS_LISTED_WHOLE: ReadonlySet<string> = new Set(["space_send_to_pane", "space_pane_checked", "space_nous_followup", "space_pane_reports", "space_ask_operator"]);
/** A gate sentence names a gate by its id: a hold category or the ask tool. */
const GATE_SENTENCE = /\b(?:RELEASE|DESTRUCTIVE|EXTERNAL|DIRECTION|space_ask_operator)\b/;
const compactSchemaTool = {
  ...toolSchemaTool,
  description: "Most tools are listed in short (no argument fields). Call this once with the names of all the tools you will use to read their whole "
    + "descriptions and argument schemas. A short-listed tool called before that is not run: it answers with its definition, and the next call runs."
};

export function compactNousDescription(text: string): string {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const first = sentences[0]!.length <= 100 || GATE_SENTENCE.test(sentences[0]!) ? sentences[0]! : `${sentences[0]!.slice(0, 100).replace(/\s+\S*$/, "")}…`;
  return [first, ...sentences.slice(1).filter((sentence) => GATE_SENTENCE.test(sentence))].join(" ");
}

export function compactNousTools(tools: NousToolDefinition[]): NousToolDefinition[] {
  return [...slimNousTools(tools).slice(0, -1).map((tool) => NOUS_LISTED_WHOLE.has(tool.name) ? tool
    : { ...tool, description: compactNousDescription(tool.description), inputSchema: { type: "object" } }), compactSchemaTool];
}

const rpcSchema = z.object({ jsonrpc: z.literal("2.0"), id: z.union([z.string(), z.number()]).optional(), method: z.string().max(100), params: z.unknown().optional() });
const callSchema = z.object({ name: z.string().max(100), arguments: z.record(z.string(), z.unknown()).optional(), _meta: z.record(z.string(), z.unknown()).optional() });

export function registerNousMcpRoute(app: FastifyInstance, deps: {
  secret: string; service: Pick<NousService, "turnRunning" | "callTool"> & Partial<Pick<NousService, "turnLaneTools" | "operatorTurn">>; tools: NousToolDefinition[] | (() => Promise<NousToolDefinition[]>); routeOptions: Record<string, unknown>;
  /** The operator's attached files: their tools answer with image blocks, which Nous's own tools cannot. */
  attachments?: Pick<NousAttachments, "tools" | "handles" | "callTool">;
  /** The turn's helpers: a helper's token works only while it and its parent turn run, with the helpers' tools only. */
  subagents?: Pick<NousSubagents, "running" | "countCall">;
  /** The Room Agent's turns on Nous's models: their token gets only the Room Agent's tools, never Nous's. */
  roomAgent?: Pick<RoomAgentNous, "running">;
  answerMs?: number;
  /** Nous Computer: does this x-space-cell proof come from the tenant's own cell? Without it, a cell turn's token is refused. */
  cellProven?: (tenantId: string, proof: string | string[] | undefined) => boolean;
  /** The box runs a browser host: a lean turn also lists NOUS_CLOUD_BROWSER_TOOLS. */
  cloudBrowser?: boolean;
  /** Sandbox-only training-data harness (eval-tools.ts): an eval turn's token needs no running turn. Default: the environment's flag. */
  evalTools?: boolean;
  /** A Dot's Claude Code turn uses this address too: its token and tools live in the worker (dot-cli-turn.ts), never Nous's. */
  dotMcp?: (token: string, message: unknown) => Promise<{ status: number; body?: unknown }>;
}): void {
  const dotMcp = deps.dotMcp ?? ((token: string, message: unknown) =>
    postToWorker<{ status: number; body?: unknown }>(CHESS_MOVE_SOCKET, "/dot-mcp", { token, message }, AbortSignal.timeout(60_000)));
  // The short-listed tools a deferred runner has read whole, by its turn token (one runner session; a failover's new token loads again).
  const loaded = new Map<string, { expiresAt: number; names: Set<string> }>();
  const evalTools = deps.evalTools ?? nousEvalToolsEnabled();
  const loadedFor = (bearer: string, expiresAt: number) => {
    for (const [key, entry] of loaded) if (entry.expiresAt < Date.now()) loaded.delete(key);
    const entry = loaded.get(bearer) ?? { expiresAt, names: new Set<string>() };
    loaded.set(bearer, entry);
    return entry.names;
  };
  registerNousCapabilitiesRoute(app, { tools: async () => typeof deps.tools === "function" ? deps.tools() : deps.tools, browser: deps.cloudBrowser === true, routeOptions: deps.routeOptions });
  // Claude Code may open a server-to-client stream first; this server only answers requests.
  // The MCP client's optional SSE GET: 405 is the spec's answer (no stream here), so it is no "request completed" line (stable 17/12: 853 a day).
  app.get(NOUS_MCP_PATH, { ...deps.routeOptions, logLevel: "warn" }, async (_request, reply) => reply.code(405).header("allow", "POST").send());
  app.post(NOUS_MCP_PATH, deps.routeOptions, async (request, reply) => {
    // format: http-header
    const bearer = /^Bearer (.+)$/.exec(String(request.headers.authorization ?? ""))?.[1];
    // format: a Dot turn's token
    if (bearer && /^dot\.[A-Za-z0-9_-]{43}$/.test(bearer)) {
      const { status, body } = await dotMcp(bearer, request.body);
      return reply.code(status).send(body);
    }
    const claims = verifyNousToken(deps.secret, bearer);
    if (!claims) return reply.code(401).send({ error: "A Nous turn token is required." });
    if (claims.tenant && !deps.cellProven?.(claims.tenant, request.headers["x-space-cell"])) return reply.code(403).send({ error: "This Nous turn runs in a cell; call through its relay." });
    const helper = claims.turnId.startsWith(NOUS_HELPER_PREFIX) ? deps.subagents?.running(claims.owner, claims.turnId) ?? null : undefined;
    if (helper === null) return reply.code(403).send({ error: "This Nous helper is over." });
    const room = claims.turnId.startsWith(ROOM_AGENT_TURN_PREFIX) ? deps.roomAgent?.running(claims.owner, claims.turnId) ?? null : undefined;
    if (room === null) return reply.code(403).send({ error: "This Room Agent turn is over." });
    // run-spaceapp selftest (1.2.6 lab: a 403 here failed it on the free model): its server-signed turn gets the server, no tools.
    const selftest = !helper && claims.turnId.startsWith(NOUS_SELFTEST_TURN_PREFIX);
    if (!helper && !room && !selftest && !isNousEvalTurn(evalTools, claims.turnId) && !deps.service.turnRunning(claims.owner, claims.turnId)) return reply.code(403).send({ error: "This Nous turn is over." });
    const parsed = rpcSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request." } });
    const { id, method, params } = parsed.data;
    if (method.startsWith("notifications/")) return reply.code(202).send();
    const answer = (result: unknown) => ({ jsonrpc: "2.0", id, result });
    if (method === "initialize") {
      return answer({ protocolVersion: "2025-11-25", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "space-nous", version: "1.0.0" } });
    }
    if (method === "ping") return answer({});
    if (room && method === "tools/list") return answer({ tools: room.tools });
    if (room && method === "tools/call") {
      const call = callSchema.safeParse(params);
      if (!call.success) return { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid tool call." } };
      return answer({ content: [{ type: "text", text: await room.call(call.data.name) }] });
    }
    const visibleTools = async () => {
      const tools = typeof deps.tools === "function" ? await deps.tools() : deps.tools;
      const lane = helper ? null : deps.service.turnLaneTools?.(claims.owner, claims.turnId) ?? null;
      return helper ? nousSubagentTools(tools) : lane ? tools.filter((tool) => lane.includes(tool.name)) : tools.filter((tool) => tool.name !== "space_lane_report");
    };
    if (method === "tools/list") {
      if (selftest) return answer({ tools: [] });
      // Claude Code defers every tool behind a ToolSearch round (57 of 62 operator turns of 20-22/12 spent one to load this); the operator's first answer skips it.
      const upfront = !helper && deps.service.operatorTurn?.(claims.owner, claims.turnId) === true;
      const tools = (await visibleTools()).map((tool) => upfront && tool.name === "space_reply_now" ? { ...tool, _meta: { "anthropic/alwaysLoad": true } } : tool);
      const listed = claims.lean ? tools.filter((tool) => NOUS_CLOUD_OPERATOR_TOOLS.has(tool.name) || (deps.cloudBrowser === true && NOUS_CLOUD_BROWSER_TOOLS.has(tool.name))) : tools;
      return answer({ tools: [...(claims.lean ? slimNousTools(listed) : claims.deferred ? compactNousTools(listed) : listed), ...(deps.attachments?.tools ?? [])] });
    }
    const compact = claims.deferred === true && !claims.lean;
    if (method === "tools/call") {
      if (selftest) return answer({ content: [{ type: "text", text: "The selftest runs no tools." }], isError: true });
      const call = callSchema.safeParse(params);
      if (!call.success) return { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid tool call." } };
      if (call.data.name === NOUS_TOOL_SCHEMA) {
        // DEV3D-029: OpenCode lists the tools as space_nous_<tool>, Codex as mcp__space_nous__<tool>; strip it like space_tool_result.
        const asked = call.data.arguments?.names;
        const names = Array.isArray(asked) ? asked.map((name) => String(name).replace(/^(?:mcp__.+?__|space_nous_(?=space_))/, "")) : null;
        const tools = await visibleTools();
        const found = Array.isArray(names) ? tools.filter((tool) => names.includes(tool.name)) : [];
        const missing = Array.isArray(names) ? names.filter((name) => !found.some((tool) => tool.name === name)) : [];
        if (compact) for (const tool of found) loadedFor(bearer!, claims.expiresAt).add(tool.name);
        const text = found.length ? JSON.stringify(found) + (missing.length ? `\nNo tool named ${missing.map(String).join(", ")}.` : "")
          : `${NOUS_TOOL_SCHEMA} takes {"names": ["space_..."]}, names from your tool list.`;
        return answer({ content: [{ type: "text", text }], isError: !found.length });
      }
      if (helper && NOUS_HELPER_EXCLUDED.has(call.data.name)) {
        return answer({ content: [{ type: "text", text: `${call.data.name} stays with Nous: say in your report what it should do.` }], isError: true });
      }
      if (compact && !NOUS_LISTED_WHOLE.has(call.data.name) && !loadedFor(bearer!, claims.expiresAt).has(call.data.name)) {
        const tool = (await visibleTools()).find((entry) => entry.name === call.data.name);
        if (tool) {
          loadedFor(bearer!, claims.expiresAt).add(tool.name);
          return answer({ content: [{ type: "text", text: `Not run yet: your list has ${tool.name} in short, so this is its whole definition. `
            + `Call it again with arguments that follow it.\n${JSON.stringify(tool)}` }], isError: true });
        }
      }
      const undeclared = effectsMissing(call.data.name, call.data.arguments);
      if (undeclared) return answer({ content: [{ type: "text", text: undeclared }], isError: true });
      if (helper) deps.subagents!.countCall(claims.turnId);
      if (deps.attachments?.handles(call.data.name)) {
        const result = await deps.attachments.callTool(claims.owner, call.data.name, call.data.arguments ?? {});
        return answer({ content: [{ type: "text", text: result.text }, ...result.images.map((image) => ({ type: "image", data: image.data, mimeType: image.mimeType }))], isError: !result.ok });
      }
      // Without Claude Code's tool id, parallel calls in one millisecond shared a Space Control request id (7/12 16:08Z "Request ID was reused").
      const callId = typeof call.data._meta?.["claudecode/toolUseId"] === "string" ? String(call.data._meta["claudecode/toolUseId"]).slice(0, 80) : `${Date.now()}-${randomUUID().slice(0, 8)}`;
      const running = helper
        ? deps.service.callTool(claims.owner, helper.parentTurnId, call.data.name, call.data.arguments ?? {}, callId, { subagentId: claims.turnId, title: helper.title, modelChoice: helper.modelChoice })
        : deps.service.callTool(claims.owner, claims.turnId, call.data.name, call.data.arguments ?? {}, callId);
      const answerMs = deps.answerMs ?? NOUS_MCP_ANSWER_MS;
      let timer: NodeJS.Timeout | undefined;
      const outcome = await Promise.race([running, new Promise<null>((resolve) => { timer = setTimeout(resolve, answerMs, null); })]).finally(() => clearTimeout(timer));
      if (!outcome) {
        request.log.warn({ owner: claims.owner, tool: call.data.name }, "Nous MCP call still running at its answer deadline.");
        running.catch((error: unknown) => request.log.warn({ err: error, tool: call.data.name }, "Nous MCP call failed after its deadline answer."));
        return answer({ content: [{ type: "text", text: `${call.data.name} did not finish within ${Math.round(answerMs / 1_000)} s: Space (most often its database) is slow right now `
          + "(Space's own stall, not your call). It keeps running and may still take effect: check its effect before you call it again "
          + "(space_read_pane after a send, the chat after space_reply_now), and call it again in a minute if it had none." }], isError: true });
      }
      // space_look answers with image blocks too (operator decision 2026-10-24: the image is shown to the model, never stored).
      return answer({ content: [{ type: "text", text: outcome.result || outcome.display }, ...(outcome.images ?? []).map((image) => ({ type: "image", data: image.data, mimeType: image.mimeType }))], isError: !outcome.ok });
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } };
  });
}

/** POSTs one request to the worker's Unix socket (where CLI processes run) and returns its JSON; aborting closes it. */
/**
 * A deploy restarts the worker (stable 2026-10-17: a turn failed with ENOENT on its socket): a call that could not connect
 * waits for it, at most `tries` times. Nothing reached the worker, so nothing runs twice.
 */
export async function postToWorkerWhenUp<T>(socketPath: string, path: string, body: unknown, signal: AbortSignal, waitMs = 10_000, tries = 6,
  onLine?: (line: Record<string, unknown>) => void): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await postToWorker<T>(socketPath, path, body, signal, onLine);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= tries || signal.aborted || (code !== "ENOENT" && code !== "ECONNREFUSED")) throw error;
      await delay(waitMs, undefined, { signal });
    }
  }
}

/**
 * `onLine`: a streamed answer (200 application/x-ndjson, operator request 2026-10-24) hands each event line over as it arrives;
 * the stream ends with {"result": …} (resolves) or {"error": …} (rejects). A plain JSON answer is read whole as before.
 */
/** The worker's error answer as an Error that keeps its code (Φ2: e.g. CLI_KILLED). */
const workerError = (payload: Record<string, unknown>, fallback: string) =>
  Object.assign(new Error(typeof payload.error === "string" ? payload.error : fallback), typeof payload.code === "string" ? { code: payload.code } : {});

export function postToWorker<T>(socketPath: string, path: string, body: unknown, signal: AbortSignal, onLine?: (line: Record<string, unknown>) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) { reject(new Error("The turn was stopped.")); return; }
    const data = JSON.stringify(body);
    const onAbort = () => { call.destroy(new Error("The turn was stopped.")); };
    // OBS-006: the body's traceId also goes as x-request-id, the id the worker's worker.socket_request line and answer carry.
    const headers = { "content-type": "application/json", "content-length": Buffer.byteLength(data), ...gatewayRequestIdHeader((body as { traceId?: string } | null)?.traceId) };
    const call = httpRequest({ socketPath, path, method: "POST", headers }, (response) => {
      let text = "";
      let settled = false;
      const streaming = /application\/x-ndjson/.test(String(response.headers["content-type"] ?? ""));
      const settle = (line: Record<string, unknown>) => {
        if (settled) return;
        if ("result" in line) { settled = true; resolve(line.result as T); }
        else if ("error" in line) { settled = true; reject(workerError(line, "The worker's answer failed.")); }
        else onLine?.(line);
      };
      const takeLines = (final: boolean) => {
        const lines = text.split("\n");
        text = final ? "" : lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          let parsed: Record<string, unknown> | null;
          try { parsed = JSON.parse(line) as Record<string, unknown>; } catch { parsed = null; }
          if (parsed) settle(parsed);
        }
      };
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => { text += chunk; if (streaming) takeLines(false); });
      response.on("end", () => {
        signal.removeEventListener("abort", onAbort);
        if (streaming) {
          takeLines(true);
          if (!settled) { settled = true; reject(new Error("The worker's answer ended early.")); }
          return;
        }
        let payload: Record<string, unknown> = {};
        try { payload = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
        if (response.statusCode === 200) resolve(payload as T);
        else reject(workerError(payload, `The worker answered HTTP ${response.statusCode ?? 0}.`));
      });
    });
    signal.addEventListener("abort", onAbort, { once: true });
    call.on("error", (error) => { signal.removeEventListener("abort", onAbort); reject(error); });
    call.end(data);
  });
}
