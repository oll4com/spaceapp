#!/usr/bin/env node
"use strict";

import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { mcpText } from "./lib/mcp-result.mjs";

const protocolVersion = "2025-11-25";
const serverInfo = { name: "space-engineercopilot", version: "1.0.0" };
const tokenHeader = "x-space-cli-browser-token";
const requestTimeoutMs = 90_000;
const text = (maxLength) => ({ type: "string", minLength: 1, maxLength });
const enumeration = (values) => ({ type: "string", enum: values.split(" ") });
const id = (prefix) => ({ type: "string", pattern: `^${prefix}:[A-Za-z0-9_-]{6,80}$` });
const projectId = id("engproj");
const areas = { type: "array", items: text(300) };
const kind = enumeration("UPGRADE AUTOMATION IMPROVEMENT FIX CHECK");
const priority = { type: "integer", minimum: 0, maximum: 3 };
const check = { type: "object", additionalProperties: false, required: ["outcome", "evidence"], properties: {
  outcome: enumeration("NEW DUPLICATE_OF ALREADY_DONE"), evidence: text(1000), projectId, compared: { type: "array", items: projectId } } };
const memoryKind = enumeration("LESSON RULE AREA_OWNER PLAYBOOK FACT");
function tool(name, description, properties = {}, required = []) {
  return { name: `space_engineer_${name}`, description, inputSchema: { type: "object", properties, required, additionalProperties: false } };
}
export const toolDefinitions = [
  tool("projects", "Lead and workers: list the owner's projects, optionally by status. No implicit count limit.", {
    status: enumeration("QUEUED READY LEASED RUNNING WAITING_QUEUE BLOCKED NEEDS_DECISION DONE FAILED CANCELLED")
  }),
  tool("project", "Read a project and its events, including worker questions and lead answers. The lead also gets `similar` for a QUEUED one: the projects to compare it with (sameOrder: same key, source or plan).", { projectId }, ["projectId"]),
  tool("submit", "Lead only: submit a project or split out an independent child. Open dedupe keys return the existing project. Include the parent in sourceRef when splitting.", {
    kind, title: text(200), brief: text(20000), source: enumeration("NOUS GOAL REVIEW MONITORING SECURITY QUEUE GITHUB OPERATOR LEAD"),
    sourceRef: text(500), dedupeKey: text(500), priority, areas, planId: text(80), model: enumeration("claude:opus gpt-6-astra")
  }, ["kind", "title", "brief"]),
  tool("triage", "Lead only: set project areas, priority, plan and, when the work needs it, the worker model (the pool leases it only on that model, within the model pin; null clears it). A QUEUED project needs check, your proof that you looked before a worker starts: NEW (compared: the ids of every sameOrder project you read), DUPLICATE_OF (projectId) or ALREADY_DONE (evidence: the commit, ticket or file on dev). NEW makes it READY, the other two close it; protected changes remain gated.", {
    projectId, kind, title: text(200), brief: text(20000), priority, areas, planId: { anyOf: [text(80), { type: "null" }] }, model: { anyOf: [enumeration("claude:opus gpt-6-astra"), { type: "null" }] }, check
  }, ["projectId"]),
  tool("status", "Lead only: retry (READY; a QUEUED one goes through triage), requeue or cancel a project with a reason. This never approves a protected change.", {
    projectId, status: enumeration("READY QUEUED CANCELLED"), reason: text(500)
  }, ["projectId", "status", "reason"]),
  tool("answer", "Lead only: answer a worker's question. Operator-only approvals must still go through Nous.", { questionId: id("engevt"), answer: text(2000) }, ["questionId", "answer"]),
  tool("next", "Worker only: start or resume this pane's assigned project and renew its lease. Never claims another worker's project."),
  tool("heartbeat", "Worker only: renew this project's lease every 10 minutes and before long waits; stop editing if ownership is lost.", { step: text(500) }),
  tool("report", "Worker only: report progress, tests and ticket for this project. DONE requires deployed dev ticket plus live:verify:dev, or completed CHECK evidence. Also report to Nous with space-progress.", {
    message: text(2000), status: enumeration("RUNNING WAITING_QUEUE BLOCKED NEEDS_DECISION DONE FAILED"),
    ticket: { type: "string", pattern: "^q-[A-Za-z0-9-]{6,80}$" }, worktree: text(500), branch: text(200)
  }, ["message"]),
  tool("spawn", "Worker only: split one finding out of your running project as its own child project (a hunt's improvement, an independent fix). key names the finding (a repeat is a duplicate). No cap on how many; each child gets its own worker, review panel and ticket, and its end lands as a CHILD_STATUS note on your project.", {
    kind, title: text(200), brief: text(20000), areas, key: text(200)
  }, ["kind", "title", "brief", "key"]),
  tool("review", "Worker only: before space-queue submit, start the three-family review panel (Claude, Codex, Gemini) on the worktree's committed diff against base: a SpaceApp worktree (var/worktrees) is always reviewed against origin/dev; a worktree of another repo (agent-workspace/active) must pass its base, e.g. origin/rel/nous-0.7.6. It answers at once; read the verdict as the newest REVIEW note with space_engineer_project (poll each minute). Families that could not answer (e.g. out of tokens) are skipped: submit on SHIP (every answer low risk) or MISSING (no family answered); on HOLD fix the findings and review again. A ticket reported with HOLD, or no review, for its commit goes to NEEDS_DECISION; so does a SHIP whose merge-base is not on dev's live HEAD, and any SHIP of another repo (a person answers that gate). A project touching apps/web needs evidence: a screenshot or video of the change from your AGENT_PROOF room, kept under agent-workspace/reports (never Agent Files).", {
    worktree: text(500), base: { type: "string", pattern: "^origin/[A-Za-z0-9][\\w./-]*$", maxLength: 200 }, evidence: { type: "array", items: { type: "object", properties: { kind: enumeration("SCREENSHOT VIDEO"), path: text(500) }, required: ["kind", "path"], additionalProperties: false } }
  }, ["worktree"]),
  tool("ask", "Worker only: ask the lead. For Warm, release, destructive or external decisions also report NEEDS_DECISION so Nous can obtain operator approval.", { question: text(2000) }, ["question"]),
  tool("lock", "Worker only: request all additional file areas before editing them. granted=false names the project holding the conflict; do not edit those files.", { areas: { ...areas, minItems: 1 } }, ["areas"]),
  tool("memory_recall", "Read Engineer Copilot memory by relevance, optionally area and kinds. Shared Space Memory remains available separately.", {
    query: { type: "string", maxLength: 300 }, area: { type: "string", maxLength: 300 }, kinds: { type: "array", items: memoryKind }
  }),
  tool("memory_save", "Save a nonsecret lesson, rule, area owner, playbook or fact. Workers' saves are associated with their own project.", {
    kind: memoryKind, key: text(300), text: text(4000), area: text(300), tags: { type: "array", items: text(60), maxItems: 20 }, pinned: { type: "boolean" }
  }, ["kind", "text"]),
  tool("memory_forget", "Delete one Engineer memory only when explicitly requested by the operator.", { memoryId: id("engmem") }, ["memoryId"])
];

// The sudo env allow-lists between the pane host and the CLI keep only the browser bridge variables, so the endpoint is derived
// from the browser command endpoint.
export function engineerEndpoint(env) {
  const base = (env.SPACE_BROWSER_COMMAND_ENDPOINT || "").match(/^(https?:\/\/[^/?#]+(?:\/[^?#]*?)?)\/api\/cli\/browser\/commands\/?$/)?.[1];
  return base ? `${base}/api/cli/engineer-copilot` : "";
}
function safeErrorMessage(value) {
  const message = value instanceof Error ? value.message : String(value || "Space Engineer Copilot request failed.");
  return message.replace(/clibrowser\.v1\.[A-Za-z0-9_.-]+/g, "[REDACTED]").replace(/(authorization|cookie|token|password)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]").slice(0, 1000);
}
async function requestJson(path, init = {}) {
  const endpoint = engineerEndpoint(process.env);
  const token = process.env.SPACE_BROWSER_ACTION_TOKEN || "";
  if (!endpoint || !token) throw new Error("The Engineer Copilot bridge is not available for this pane (SPACE_BROWSER_COMMAND_ENDPOINT, SPACE_BROWSER_ACTION_TOKEN).");
  const response = await fetch(`${endpoint}${path}`, { ...init, signal: AbortSignal.timeout(requestTimeoutMs),
    headers: { ...(init.body ? { "content-type": "application/json" } : {}), [tokenHeader]: token } });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message || payload?.message || `Space Engineer Copilot request returned HTTP ${response.status}.`);
  return payload;
}
const get = (path) => requestJson(path, { method: "GET" });
const post = (path, body) => requestJson(path, { method: "POST", body: JSON.stringify(body) });
const query = (args, keys) => { const params = new URLSearchParams(); for (const key of keys) if (args[key] !== undefined) params.set(key, String(args[key])); const text = params.toString(); return text ? `?${text}` : ""; };

export async function callTool(name, args = {}) {
  const definition = toolDefinitions.find((item) => item.name === name);
  if (!definition) throw new Error(`Unknown Space Engineer Copilot tool ${name}.`);
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be an object.");
  for (const key of Object.keys(args)) if (!(key in definition.inputSchema.properties)) throw new Error(`Unknown argument ${key}.`);
  for (const key of definition.inputSchema.required) if (args[key] === undefined) throw new Error(`Missing argument ${key}.`);
  const projectPath = () => {
    if (!/^engproj:[A-Za-z0-9_-]{6,80}$/.test(args.projectId ?? "")) throw new Error("Invalid projectId.");
    return `/projects/${encodeURIComponent(args.projectId)}`;
  };
  const without = (key) => Object.fromEntries(Object.entries(args).filter(([name]) => name !== key));
  switch (name) {
    case "space_engineer_projects": return get(`/projects${query(args, ["status"])}`);
    case "space_engineer_project": return get(projectPath());
    case "space_engineer_submit": return post("/projects", args);
    case "space_engineer_triage": return post(`${projectPath()}/triage`, without("projectId"));
    case "space_engineer_status": return post(`${projectPath()}/status`, without("projectId"));
    case "space_engineer_answer": {
      if (!/^engevt:[A-Za-z0-9_-]{6,80}$/.test(args.questionId ?? "")) throw new Error("Invalid questionId.");
      return post(`/questions/${encodeURIComponent(args.questionId)}/answer`, { answer: args.answer });
    }
    case "space_engineer_next": return post("/next", {});
    case "space_engineer_heartbeat": return post("/heartbeat", args);
    case "space_engineer_report": return post("/report", args);
    case "space_engineer_spawn": return post("/spawn", args);
    case "space_engineer_review": return post("/review", args);
    case "space_engineer_ask": return post("/ask", args);
    case "space_engineer_lock": return post("/lock", args);
    case "space_engineer_memory_recall": return post("/memory/recall", args);
    case "space_engineer_memory_save": return post("/memory", args);
    case "space_engineer_memory_forget": {
      if (!/^engmem:[A-Za-z0-9_-]{6,80}$/.test(args.memoryId ?? "")) throw new Error("Invalid memoryId.");
      return requestJson(`/memory/${encodeURIComponent(args.memoryId)}`, { method: "DELETE" });
    }
  }
}

function toolResult(payload) {
  return { content: [{ type: "text", text: mcpText(payload) }], structuredContent: payload, isError: false };
}
function toolError(error) {
  const message = safeErrorMessage(error);
  return { content: [{ type: "text", text: message }], structuredContent: { ok: false, code: "SPACE_ENGINEER_REQUEST_FAILED", message }, isError: true };
}

function main() {
  let initialized = false;
  const input = readline.createInterface({ input: process.stdin });
  const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  const sendError = (messageId, code, message) => send({ jsonrpc: "2.0", id: messageId, error: { code, message } });
  input.on("line", (line) => {
    void (async () => {
      let message;
      try { message = JSON.parse(line); } catch { sendError(null, -32700, "Parse error"); return; }
      if (message.method === "initialize") { send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo } }); return; }
      if (message.method === "notifications/initialized") { initialized = true; return; }
      if (!initialized) { sendError(message.id ?? null, -32002, "Client did not send initialized notification"); return; }
      if (message.method === "tools/list") { send({ jsonrpc: "2.0", id: message.id, result: { tools: toolDefinitions } }); return; }
      if (message.method === "tools/call") {
        try { send({ jsonrpc: "2.0", id: message.id, result: toolResult(await callTool(message.params?.name, message.params?.arguments ?? {})) }); }
        catch (error) { send({ jsonrpc: "2.0", id: message.id, result: toolError(error) }); }
        return;
      }
      sendError(message.id ?? null, -32601, "Method not found");
    })();
  });
}

// Run as the MCP server; a CLI whose MCP catalog predates this server calls a tool from its shell:
// node /opt/spaceapp/scripts/space-engineer-copilot-mcp.mjs call space_engineer_next '{}'
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv[2] === "call") callTool(process.argv[3], JSON.parse(process.argv[4] ?? "{}")).then((result) => console.log(JSON.stringify(result, null, 2)), (error) => { console.error(safeErrorMessage(error)); process.exit(1); });
  else main();
}
