/**
 * Chat Completions -> Claude Messages for Nous Cloud boxes on run-spaceapp 1.2.5 (operator 29/11, nous_msg:7561fe8b, plan clipboard:xYeM1YwxFLTd):
 * their OpenCode asks the box entry's Chat Completions with model `auto`, which the Gateway's Claude route cannot serve (Messages only), so
 * those turns ran on Codex. The entry asks Claude in Messages and answers in Chat Completions; the reverse of the Gateway's messages-to-chat.ts.
 * Text, images, tools and tool results map one to one; reasoning fields have no Messages equivalent and are dropped.
 */
import { Readable } from "node:stream";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const partsOf = (content: unknown): Json[] => (typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content.filter(isObject) : []);
const textOf = (content: unknown) => partsOf(content).filter((part) => part.type === "text" && typeof part.text === "string").map((part) => part.text as string).join("\n");
// The box's OpenCode sets 16,000 (opencode-nous.mjs model limit); Messages requires one.
const DEFAULT_MAX_TOKENS = 16_000;
const CACHE = { type: "ephemeral" } as const;

function imageBlock(part: Json): Json | null {
  const url = isObject(part.image_url) ? part.image_url.url : part.image_url;
  if (typeof url !== "string") return null;
  const data = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  return { type: "image", source: data ? { type: "base64", media_type: data[1], data: data[2] } : { type: "url", url } };
}
const parsedArguments = (text: unknown) => {
  try { const value = JSON.parse(typeof text === "string" && text ? text : "{}") as unknown; return isObject(value) ? value : {}; } catch { return {}; }
};

/** The Messages body for a Chat Completions body, on the Gateway's Claude auto; cached up to the system text and the last message, as Claude Code does. */
export function messagesRequestOfChat(chat: Json): Json {
  const system = (Array.isArray(chat.messages) ? chat.messages.filter(isObject) : []).filter((message) => message.role === "system" || message.role === "developer").map((message) => textOf(message.content)).filter(Boolean).join("\n\n");
  const messages: Array<{ role: "user" | "assistant"; content: Json[] }> = [];
  const push = (role: "user" | "assistant", blocks: Json[]) => {
    if (!blocks.length) return;
    const last = messages.at(-1);
    // Messages takes one turn per role: tool results and the next user words share one user turn.
    if (last?.role === role) last.content.push(...blocks); else messages.push({ role, content: blocks });
  };
  for (const message of Array.isArray(chat.messages) ? chat.messages.filter(isObject) : []) {
    if (message.role === "assistant") {
      const text = textOf(message.content);
      const calls = (Array.isArray(message.tool_calls) ? message.tool_calls.filter(isObject) : []).map((call) => {
        const fn = isObject(call.function) ? call.function : {};
        return { type: "tool_use", id: String(call.id ?? ""), name: String(fn.name ?? ""), input: parsedArguments(fn.arguments) };
      });
      push("assistant", [...(text ? [{ type: "text", text }] : []), ...calls]);
    } else if (message.role === "tool") {
      push("user", [{ type: "tool_result", tool_use_id: String(message.tool_call_id ?? ""), content: textOf(message.content) || "(empty)" }]);
    } else if (message.role === "user") {
      push("user", partsOf(message.content).flatMap((part) => (part.type === "text" && typeof part.text === "string" && part.text ? [{ type: "text", text: part.text }]
        : part.type === "image_url" ? [imageBlock(part)].filter((block): block is Json => block !== null) : [])));
    }
  }
  const lastBlock = messages.at(-1)?.content.at(-1);
  if (lastBlock) lastBlock.cache_control = CACHE;
  const max = [chat.max_completion_tokens, chat.max_tokens].find((value): value is number => typeof value === "number" && value > 0);
  const body: Json = { model: "auto", max_tokens: max ?? DEFAULT_MAX_TOKENS, messages };
  if (system) body.system = [{ type: "text", text: system, cache_control: CACHE }];
  // Chat takes 0-2, Messages 0-1.
  if (typeof chat.temperature === "number") body.temperature = Math.min(1, Math.max(0, chat.temperature));
  if (typeof chat.top_p === "number") body.top_p = chat.top_p;
  const stop = typeof chat.stop === "string" ? [chat.stop] : Array.isArray(chat.stop) ? chat.stop.filter((item) => typeof item === "string") : [];
  if (stop.length) body.stop_sequences = stop;
  if (chat.stream === true) body.stream = true;
  const tools = (Array.isArray(chat.tools) ? chat.tools.filter(isObject) : []).map((tool) => (isObject(tool.function) ? tool.function : {})).filter((fn) => typeof fn.name === "string");
  if (tools.length) body.tools = tools.map((fn) => ({ name: fn.name, description: typeof fn.description === "string" ? fn.description : "", input_schema: isObject(fn.parameters) ? fn.parameters : { type: "object", properties: {} } }));
  const choice = chat.tool_choice;
  if (tools.length && choice !== undefined) {
    body.tool_choice = choice === "required" ? { type: "any" } : choice === "none" ? { type: "none" }
      : isObject(choice) && isObject(choice.function) ? { type: "tool", name: String(choice.function.name ?? "") } : { type: "auto" };
  }
  return body;
}

const FINISH: Record<string, string> = { end_turn: "stop", stop_sequence: "stop", max_tokens: "length", tool_use: "tool_calls", refusal: "content_filter" };
const finishOf = (stop: unknown) => (typeof stop === "string" ? FINISH[stop] ?? "stop" : "stop");
type Usage = { input: number; cacheRead: number; cacheWrite: number; output: number };
const num = (value: unknown) => (typeof value === "number" ? value : 0);
function addUsage(into: Usage, usage: unknown) {
  if (!isObject(usage)) return;
  if (typeof usage.input_tokens === "number") into.input = usage.input_tokens;
  if (typeof usage.cache_read_input_tokens === "number") into.cacheRead = usage.cache_read_input_tokens;
  if (typeof usage.cache_creation_input_tokens === "number") into.cacheWrite = usage.cache_creation_input_tokens;
  if (typeof usage.output_tokens === "number") into.output = usage.output_tokens;
}
const chatUsage = (usage: Usage) => {
  const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
  return { prompt_tokens: prompt, completion_tokens: usage.output, total_tokens: prompt + usage.output, prompt_tokens_details: { cached_tokens: usage.cacheRead } };
};

/** A Chat Completions answer for a non-streamed Messages answer. */
export function chatResponseOfMessages(answer: unknown): Json {
  const message = isObject(answer) ? answer : {};
  const blocks = Array.isArray(message.content) ? message.content.filter(isObject) : [];
  const text = blocks.filter((block) => block.type === "text" && typeof block.text === "string").map((block) => block.text as string).join("");
  const calls = blocks.filter((block) => block.type === "tool_use").map((block) => ({ id: String(block.id ?? ""), type: "function", function: { name: String(block.name ?? ""), arguments: JSON.stringify(block.input ?? {}) } }));
  const usage: Usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  addUsage(usage, message.usage);
  return { id: `chatcmpl-${String(message.id ?? Date.now().toString(36))}`, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: String(message.model ?? "auto"),
    choices: [{ index: 0, message: { role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: finishOf(message.stop_reason) }],
    usage: chatUsage(usage) };
}

/** Chat Completions SSE lines for a Messages SSE stream: text and tool-call deltas as they come, the finish and usage at the end, then [DONE]. */
export async function* chatStreamOfMessages(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  let id = `chatcmpl-${Date.now().toString(36)}`;
  let model = "auto";
  const created = Math.floor(Date.now() / 1000);
  const usage: Usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  const tools = new Map<number, number>();
  let finish: string | null = null;
  const chunk = (choices: Json[], extra: Json = {}) => `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices, ...extra })}\n\n`;
  const delta = (value: Json) => chunk([{ index: 0, delta: value, finish_reason: null }]);
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = pending.split("\n");
      pending = done ? "" : lines.pop() ?? "";
      for (const line of lines) {
        const data = line.startsWith("data:") ? line.slice(5).trim() : "";
        if (!data) continue;
        let event: unknown;
        try { event = JSON.parse(data); } catch { continue; }
        if (!isObject(event)) continue;
        if (event.type === "message_start" && isObject(event.message)) {
          if (typeof event.message.id === "string") id = `chatcmpl-${event.message.id}`;
          if (typeof event.message.model === "string") model = event.message.model;
          addUsage(usage, event.message.usage);
          yield delta({ role: "assistant", content: "" });
        } else if (event.type === "content_block_start" && isObject(event.content_block) && event.content_block.type === "tool_use") {
          const index = tools.size;
          tools.set(num(event.index), index);
          yield delta({ tool_calls: [{ index, id: String(event.content_block.id ?? `call_${index}`), type: "function", function: { name: String(event.content_block.name ?? ""), arguments: "" } }] });
        } else if (event.type === "content_block_delta" && isObject(event.delta)) {
          if (event.delta.type === "text_delta" && typeof event.delta.text === "string" && event.delta.text) yield delta({ content: event.delta.text });
          const index = tools.get(num(event.index));
          if (event.delta.type === "input_json_delta" && index !== undefined && typeof event.delta.partial_json === "string" && event.delta.partial_json) {
            yield delta({ tool_calls: [{ index, function: { arguments: event.delta.partial_json } }] });
          }
        } else if (event.type === "message_delta") {
          addUsage(usage, event.usage);
          if (isObject(event.delta) && event.delta.stop_reason) finish = finishOf(event.delta.stop_reason);
        } else if (event.type === "error") {
          const message = isObject(event.error) && typeof event.error.message === "string" ? event.error.message : "Claude's stream failed.";
          yield `data: ${JSON.stringify({ error: { message, type: "api_error", code: 502 } })}\n\n`;
          return;
        }
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
  yield chunk([{ index: 0, delta: {}, finish_reason: finish ?? "stop" }]);
  yield chunk([], { usage: chatUsage(usage) });
  yield "data: [DONE]\n\n";
}

/**
 * Asks the Gateway's Claude (Messages, auto) for a Chat Completions body; its answer in Chat Completions, or `refused` with the Gateway's status
 * (0: not reachable) when Claude did not take it, so the entry asks the key's Chat auto as before.
 */
export async function chatOnClaude(gatewayUrl: string, headers: Record<string, string>, chat: Json, fetchImpl: typeof fetch, signal: AbortSignal):
  Promise<{ type: string; body: unknown } | { refused: number }> {
  const answer = await fetchImpl(`${gatewayUrl.replace(/\/$/, "")}/pools/space/v1/messages`, {
    method: "POST", headers: { ...headers, "content-type": "application/json" }, signal, body: JSON.stringify(messagesRequestOfChat(chat))
  }).catch(() => null);
  if (!answer?.ok || !answer.body) { await answer?.body?.cancel().catch(() => undefined); return { refused: answer?.status ?? 0 }; }
  if (chat.stream !== true) return { type: "application/json", body: chatResponseOfMessages(await answer.json().catch(() => null)) };
  return { type: "text/event-stream", body: Readable.from(chatStreamOfMessages(answer.body)) };
}
