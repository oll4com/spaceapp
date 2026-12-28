import { councilEvidenceSchema, type CouncilEvidence } from "@space/contracts";
import { CODEX_LB_BASE_URL, getCodexApiKey, ProviderFailure, runWithProviderSlot } from "../asteroids-arena/providers.js";
import { extractJsonObject } from "../asteroids-arena/protocol.js";
import { loadCodexModels } from "../benchmark-routes.js";
import { gatewayRequestIdHeader } from "../gateway-request-id.js";
import type { GatewayMessage } from "../gateway-fallback.js";
import { buildSearchPrompt } from "./prompts.js";
import { clip } from "./ranking.js";

const SEARCH_TIMEOUT_MS = 150_000;

/** The final message of a streamed Responses reply and its url citations (the gateway streams items; response.completed carries no output). */
export function finalMessageFromResponsesStream(stream: string): { text: string; citations: Array<{ title: string; url: string; start: number; end: number }> } {
  let message = { text: "", citations: [] as Array<{ title: string; url: string; start: number; end: number }> };
  for (const line of stream.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    try {
      const event = JSON.parse(line.slice(6)) as { type?: string; item?: { type?: string; content?: Array<{ type?: string; text?: string;
        annotations?: Array<{ type?: string; url?: string; title?: string; start_index?: number; end_index?: number }> }> } };
      if (event.type !== "response.output_item.done" || event.item?.type !== "message") continue;
      const parts = (event.item.content ?? []).filter((part) => part.type === "output_text");
      let offset = 0;
      const citations: typeof message.citations = [];
      for (const part of parts) {
        for (const note of part.annotations ?? []) {
          if (note.type === "url_citation" && note.url) citations.push({ title: note.title ?? "", url: note.url, start: offset + (note.start_index ?? 0), end: offset + (note.end_index ?? 0) });
        }
        offset += (part.text ?? "").length;
      }
      message = { text: parts.map((part) => part.text ?? "").join(""), citations };
    } catch {
      // Keep-alive and partial lines are not JSON.
    }
  }
  return message;
}

export function finalTextFromResponsesStream(stream: string): string {
  return finalMessageFromResponsesStream(stream).text;
}

const evidenceOf = (title: string, url: string, finding: string) =>
  councilEvidenceSchema.safeParse({ title: clip(title.trim(), 200), url: url.trim(), finding: clip(finding.replace(/\s+/g, " ").trim(), 400) });

/**
 * Findings the search model reported as JSON; when it answered in prose instead, its url citations with the cited
 * sentence. Only well-formed http(s) links survive.
 */
export function parseSearchFindings(text: string, citations: ReadonlyArray<{ title: string; url: string; start: number; end: number }> = []): CouncilEvidence[] {
  const json = extractJsonObject(text);
  if (json) {
    try {
      const findings = (JSON.parse(json) as { findings?: unknown }).findings;
      if (Array.isArray(findings)) {
        const parsed = findings.flatMap((raw) => {
          const item = raw as Record<string, unknown>;
          const result = evidenceOf(String(item.title ?? ""), String(item.url ?? ""), String(item.finding ?? ""));
          return result.success ? [result.data] : [];
        });
        if (parsed.length) return parsed.slice(0, 3);
      }
    } catch {
      // Fall through to the citations.
    }
  }
  const seen = new Set<string>();
  return citations.flatMap((citation) => {
    if (seen.has(citation.url)) return [];
    seen.add(citation.url);
    // The sentence that carries the citation, without the markdown link itself.
    const before = text.slice(0, citation.start);
    const sentence = text.slice(Math.max(before.lastIndexOf(". "), before.lastIndexOf("\n"), 0), citation.start).replace(/^[.\s]+/, "");
    const result = evidenceOf(citation.title || citation.url, citation.url, sentence || citation.title);
    return result.success ? [result.data] : [];
  }).slice(0, 3);
}

/** One web search through Space Gateway's /v1/responses with the Codex backend's web_search tool (no extra cost), on the catalog's strongest GPT; an empty result is tried once more. */
export async function searchWebThroughGateway(query: string, question: string, signal: AbortSignal, traceId?: string): Promise<CouncilEvidence[]> {
  const model = (await loadCodexModels(traceId))[0]!.id.slice("codex/".length);
  const found = await searchOnce(model, query, question, signal, traceId);
  return found.length ? found : searchOnce(model, query, question, signal, traceId);
}

function searchOnce(model: string, query: string, question: string, signal: AbortSignal, traceId: string | undefined): Promise<CouncilEvidence[]> {
  return runWithProviderSlot("codex", async () => {
    const key = await getCodexApiKey();
    if (!key) throw new ProviderFailure("error", "The Space Gateway key is unavailable.");
    const response = await fetch(`${CODEX_LB_BASE_URL}/v1/responses`, {
      method: "POST",
      signal: AbortSignal.any([signal, AbortSignal.timeout(SEARCH_TIMEOUT_MS)]),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...gatewayRequestIdHeader(traceId) },
      body: JSON.stringify({
        model,
        input: [{ role: "user", content: buildSearchPrompt(query, question) }],
        tools: [{ type: "web_search" }],
        reasoning: { effort: "low" },
        stream: true,
        store: false
      })
    });
    if (!response.ok) {
      // R74: Space Gateway's own words say when a search can run again ("Rate limit exceeded. Try again in 300s").
      const said = (await response.json().catch(() => null) as { error?: { message?: string } } | null)?.error?.message?.slice(0, 200);
      throw new ProviderFailure(response.status === 429 ? "quota" : "error", `Web search HTTP ${response.status}${said ? `: ${said}` : ""}`);
    }
    const message = finalMessageFromResponsesStream(await response.text());
    return parseSearchFindings(message.text, message.citations);
  }, signal);
}

/** Claude's search on Space Gateway's Messages route (19/12: answers with web_search on Max; CLAUDE_SUBSCRIPTION keeps it off the paid API key). */
export const CLAUDE_SEARCH_MODEL = "claude-haiku-4-5";
/** Azure OpenAI's Responses web_search on Space Gateway's Azure pool (19/12 probe: url_citation answers). */
export const AZURE_SEARCH_MODEL = "gpt-5.4-mini";
// shortcut: each model route gets 15 s of the caller's budget so a hung one leaves time for the next; raise it if answers come cut by it.
const ROUTE_TIMEOUT_MS = 15_000;
const SEARCH_SYSTEM = "Search the web, then write your answer as plain text: only the JSON object the user asks for.";

type PoolSearchIo = { fetch?: typeof fetch; key?: () => Promise<string | null> };
type SearchRoute = { name: string; run: (key: string | null, signal: AbortSignal) => Promise<CouncilEvidence[]> };

/** A gateway refusal the chain names and passes over (429, 5xx, 4xx). */
async function gatewayJson(io: PoolSearchIo, url: string, init: RequestInit): Promise<Response> {
  const response = await (io.fetch ?? fetch)(url, init);
  if (!response.ok) throw new Error(String(response.status));
  return response;
}

/**
 * 2026-11-07 REVIEW (space_web_search 10 of 10 failed while every Codex week was spent) and operator 19/12 («έχεις τόσους providers»): while Codex is out
 * the search tries every route that can search, in order, in the caller's budget: Groq browser_search, Claude web_search, Azure web_search.
 * Not asked (19/12 probes): Gemini (Space Gateway's chat route refuses google_search), DuckDuckGo (anomaly page from the third request) and
 * Bing (without cookies it answers unrelated pages), so no route answers from memory or with wrong pages.
 */
export function createPoolSearch(io: PoolSearchIo = {}) {
  return async (query: string, question: string, signal: AbortSignal, traceId?: string): Promise<CouncilEvidence[]> => {
    const prompt = buildSearchPrompt(query, question);
    const auth = (key: string) => ({ Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...gatewayRequestIdHeader(traceId) });
    const need = (key: string | null) => { if (!key) throw new Error("no Space Gateway key"); return key; };
    const routes: SearchRoute[] = [
      { name: "groq openai/gpt-oss-120b", run: async (key, routeSignal) => {
        const payload = await (await gatewayJson(io, `${CODEX_LB_BASE_URL}/pools/groq/v1/chat/completions`, { method: "POST", signal: routeSignal, headers: auth(need(key)),
          // Asked for JSON, gpt-oss called a "json" tool it was not given and Groq answered 400 tool_use_failed (20/11 probe); the system line stops that.
          body: JSON.stringify({ model: "openai/gpt-oss-120b", reasoning_effort: "low", tools: [{ type: "browser_search" }], messages: [{ role: "system", content: "Search with "
            + "browser_search, then write your answer as plain text: only the JSON object the user asks for. browser_search is your only tool; never call a tool named json or any other." },
          { role: "user", content: prompt }] }) })).json() as { choices?: Array<{ message?: GatewayMessage }> };
        return poolSearchFindings(payload?.choices?.[0]?.message ?? {});
      } },
      { name: `claude ${CLAUDE_SEARCH_MODEL}`, run: async (key, routeSignal) => claudeSearchFindings(await (await gatewayJson(io, `${CODEX_LB_BASE_URL}/v1/messages`, {
        method: "POST", signal: routeSignal, headers: { ...auth(need(key)), "x-api-key": need(key), "anthropic-version": "2023-06-01", "x-space-gateway-route": "CLAUDE_SUBSCRIPTION" },
        body: JSON.stringify({ model: CLAUDE_SEARCH_MODEL, max_tokens: 1500, system: SEARCH_SYSTEM, messages: [{ role: "user", content: prompt }],
          tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 2 }] }) })).json()) },
      { name: `azure ${AZURE_SEARCH_MODEL}`, run: async (key, routeSignal) => {
        const message = finalMessageFromResponsesStream(await (await gatewayJson(io, `${CODEX_LB_BASE_URL}/pools/azure/v1/responses`, {
          method: "POST", signal: routeSignal, headers: auth(need(key)),
          body: JSON.stringify({ model: AZURE_SEARCH_MODEL, input: [{ role: "user", content: prompt }], tools: [{ type: "web_search" }], stream: true, store: false }) })).text());
        return parseSearchFindings(message.text, message.citations);
      } }
    ];
    const key = await (io.key ?? getCodexApiKey)();
    const tried: string[] = [];
    for (const route of routes) {
      if (signal.aborted) break;
      try {
        const found = await route.run(key, AbortSignal.any([signal, AbortSignal.timeout(ROUTE_TIMEOUT_MS)]));
        if (found.length) return found;
        tried.push(`${route.name} empty`);
      } catch (error) {
        if (signal.aborted) break;
        tried.push(`${route.name} ${(error as Error)?.name === "TimeoutError" ? "timeout" : (error as Error)?.message ?? error}`);
      }
    }
    if (signal.aborted) throw signal.reason;
    if (tried.every((line) => line.endsWith(" empty"))) return [];
    throw new Error(`no search route answered: ${tried.join(", ")}`);
  };
}

/** The search Nous uses while the Codex pool is out (nous/web.ts fallbackSearch). */
export const searchWebThroughPool = createPoolSearch();

type ClaudeBlock = { type?: string; text?: string; citations?: Array<{ url?: string; title?: string }>; content?: Array<{ type?: string; url?: string; title?: string }> };

/** Claude's text (the JSON the prompt asks for), else its cited sentences, else the pages web_search returned. */
export function claudeSearchFindings(payload: { content?: ClaudeBlock[] }): CouncilEvidence[] {
  let text = "";
  const citations: Array<{ title: string; url: string; start: number; end: number }> = [];
  const pages: typeof citations = [];
  for (const block of payload?.content ?? []) {
    if (block.type === "text") {
      text += block.text ?? "";
      for (const cite of block.citations ?? []) if (cite.url) citations.push({ title: cite.title ?? "", url: cite.url, start: text.length, end: text.length });
    }
    if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const page of block.content) if (page.type === "web_search_result" && page.url) pages.push({ title: page.title ?? "", url: page.url, start: 0, end: 0 });
    }
  }
  const found = parseSearchFindings(text, citations);
  return found.length ? found : parseSearchFindings("", pages);
}

/** Groq's answer's findings: its text (the JSON the prompt asks for, without its 【n†Lx-Ly】 source marks), else the pages browser_search opened. */
export function poolSearchFindings(message: GatewayMessage): CouncilEvidence[] {
  const tools = Array.isArray(message.executed_tools) ? message.executed_tools as Array<{ search_results?: { results?: Array<{ title?: string; url?: string }> } }> : [];
  const citations = tools.flatMap((tool) => tool?.search_results?.results ?? []).flatMap((page) => page?.url ? [{ title: page.title ?? "", url: page.url, start: 0, end: 0 }] : []);
  return parseSearchFindings(typeof message.content === "string" ? message.content.replace(/【[^】]*】/g, "") : "", citations);
}
