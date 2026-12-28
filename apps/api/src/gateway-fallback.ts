/** Every route refused, or answered nothing usable. `codexRestsUntil` (ms): Codex is not asked before then; in the past when it does not rest. */
export class GatewayNoRoomError extends Error {
  constructor(message: string, readonly codexRestsUntil = 0) { super(message); }
}
/** One route on Space Gateway's chat completions: `/v1` is the Codex pool, `/pools/<provider>/v1` a key pool. */
/** `timeoutMs` overrides the caller's for this route (a reasoning model asked last needs longer than the free pools before it). */
export type GatewayRoute = { path: string; model: string; body?: Record<string, unknown>; timeoutMs?: number };
/** What the first route with room answered (Groq's search adds `executed_tools`), with the model and usage its gateway answer reported. */
export type GatewayMessage = { content?: unknown; executed_tools?: unknown; model?: unknown; usage?: unknown };

/**
 * After Codex, the free pools Nous Live uses (plan clipboard:VypZ4sl7NR04 M6, 20/11). Claude's subscription answers 429 to every request that is not
 * Claude Code (20/11: 107 of 107 internal-key calls since 19/11; Haiku and Sonnet probed), so it is not asked; the paid Claude API key never is.
 */
export const FREE_POOLS: readonly GatewayRoute[] = [{ path: "/pools/gemini/v1", model: "gemini-3-flash-preview" },
  { path: "/pools/gemini/v1", model: "gemini-3.5-flash-lite" }, { path: "/pools/groq/v1", model: "openai/gpt-oss-120b" }];
/**
 * The granted pools (Adaption $2,481.88, Z.AI $300 to 5/1/2027), asked before the free tiers by the API's non-Nous background asks (Dot, the card translator):
 * on 7/12 the free tiers were spent by 17:00 WIB while these sat idle. Never Nous (operator rule 13/11) and never code work.
 */
export const GRANTED_POOLS: readonly GatewayRoute[] = [{ path: "/pools/adaption/v1", model: "deepseek-v4.1-flash-1017" }, { path: "/pools/zai/v1", model: "glm-4.7" }];
// shortcut: a Codex 429 rests Codex 30 minutes because the pool's refusal names no reset; read the reset once Space Gateway sends it.
const CODEX_REST_MS = 30 * 60_000;
const POOL_REST_MS = 5 * 60_000;
const CREDIT_REST_MS = 60 * 60_000;
/** One rest for every caller: they share the API's key, so a 429 to one is a 429 to all (21/11: the card and step translators each re-asked a spent pool). */
let codexRestsUntil = 0;

/**
 * The API's own background asks (the card translator, the Room Agent's autopilot, Nous's search while Codex is out): Codex first unless it refused
 * with 429 in the last 30 minutes, then each pool in order; the first answer with content wins. A Codex route (`/v1`) may also sit among `pools`
 * (the card translator asks it last); the Codex rest is shared by every caller.
 */
export function createGatewayFallback(fetchImpl?: typeof fetch) {
  // shortcut: per caller, not shared like Codex's rest, so each caller re-learns a spent pool once; share it if callers multiply.
  const poolRests = new Map<string, number>();
  const restKey = (route: GatewayRoute) => `${route.path} ${route.model}`;
  return async (input: { root: string; headers: Record<string, string>; codexModel?: string | null; pools?: readonly GatewayRoute[];
    body: Record<string, unknown>; timeoutMs: number; signal?: AbortSignal; accept?: (content: unknown) => boolean }): Promise<GatewayMessage> => {
    const routes = [...(input.codexModel ? [{ path: "/v1", model: input.codexModel }] : []), ...(input.pools ?? FREE_POOLS)]
      .filter((route) => route.path !== "/v1" || Date.now() >= codexRestsUntil);
    const open = routes.filter((route) => (poolRests.get(restKey(route)) ?? 0) <= Date.now());
    const refused: string[] = [];
    // Cut at the token cap (stable 7 days to 6/12: 213 groq gpt-oss answers stopped at 3072, the card translator read half a JSON object): the next route is asked, the cut answer kept only if none answers.
    let cut: GatewayMessage | undefined;
    // Every route resting: all are asked as before, so a pool back early still answers.
    for (const route of open.length ? open : routes) {
      const isCodex = route.path === "/v1";
      const signal = AbortSignal.timeout(route.timeoutMs ?? input.timeoutMs);
      const response = await (fetchImpl ?? fetch)(`${input.root}${route.path}/chat/completions`, {
        method: "POST", headers: input.headers, signal: input.signal ? AbortSignal.any([input.signal, signal]) : signal,
        body: JSON.stringify({ model: route.model, ...(isCodex ? { store: false } : {}), ...input.body, ...route.body })
      }).catch((error: unknown) => { if (input.signal?.aborted) throw error; return null; });
      const payload = response?.ok ? (await response.json().catch(() => null)) as { model?: unknown; usage?: unknown; choices?: Array<{ message?: GatewayMessage; finish_reason?: string }> } | null : null;
      const choice = payload?.choices?.[0];
      const message = choice?.message && { ...choice.message, model: payload?.model ?? route.model, usage: payload?.usage };
      // An answer its caller cannot use (8/12: the card translator's 4,141 characters that were no JSON object) asks the next route like a cut one.
      const usable = choice?.finish_reason !== "length" && (input.accept?.(message?.content) ?? true);
      if (message?.content && usable) return message;
      if (message?.content) { cut ??= message; refused.push(`${route.model} ${choice?.finish_reason === "length" ? "cut" : "unusable"}`); continue; }
      if (isCodex && response?.status === 429) codexRestsUntil = Date.now() + CODEX_REST_MS;
      // A pool without room (429, 503 no_accounts, 402 credit) rests: 7 days to 10/12, 9,677 refusals as one caller asked 4 spent pools on every call.
      if (!isCodex && response && [402, 429, 503].includes(response.status)) {
        const after = Number(response.headers.get("retry-after"));
        poolRests.set(restKey(route), Date.now() + (after > 0 ? after * 1000 : response.status === 402 ? CREDIT_REST_MS : POOL_REST_MS));
      }
      refused.push(`${route.model} ${response ? (response.ok ? "empty" : response.status) : "unreachable"}`);
    }
    if (cut) return cut;
    throw new GatewayNoRoomError(`Space Gateway found no route with room: ${refused.join(", ")}.`, codexRestsUntil);
  };
}
