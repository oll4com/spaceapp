import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import type { RawData, WebSocket } from "ws";
import { z } from "zod";
import type { NousCloudPolicy } from "@space/contracts";
import { readPresentedApiKey } from "@space/gateway";
import { bridgeGrantVoice, grantVoice, type GrantConnect } from "./grant-voice-bridge.js";
import { LIVEKIT_GRANT_CLOSED, liveKitMeter, type LiveKitMeter } from "./livekit-meter.js";
import { activeNousCloudKey, NOUS_CLOUD_KEY_PREFIX, NOUS_CLOUD_LIVE_SESSION_PATH, NOUS_CLOUD_LIVE_VOICE_PATH, type NousCloudGateway } from "./nous-cloud-routes.js";
import { grantVoicePlan, readGrantKeys, type GrantKeys, type GrantVoicePlan } from "./voice-grants.js";

/**
 * A Nous Cloud box's Live voice (plan clipboard:-5Mce2Hy6JSm step 4): the box asks a session here with its own Gateway key, so every
 * second and character is metered on its account (livekit-meter.ts) and the account's Live cap (`nousCloudPolicy.live.usdPerDay`) holds.
 * The voice speaks the Local PC's protocol the box's relay already bridges (nous/live/relay.ts): binary 16 kHz PCM in, binary 24 kHz PCM out,
 * `user_transcript`/`assistant_text`/`listening`/`error` out, `text` in. Behind it: the LiveKit grant hears and speaks, and the box key's
 * paid Codex step (priced on the key's own limits; never a free model) answers. LiveKit's keys never leave this server.
 */
// Operator 5/12 (decision 72028): Codex; the CLAUDE route (Max subscriptions) serves Claude Code only, so this plain call got 429 on any Claude model.
// /pools/space takes only <route>:<model> ids (a bare id is a 400 model_not_found, lab 5/12 03:25Z).
export const NOUS_CLOUD_LIVE_MODEL = "codex:gpt-5.6-luna";
/** Technical: the box opens the voice socket right after the session call; an unused ticket frees itself. */
export const NOUS_CLOUD_LIVE_TICKET_MS = 120_000;
const LLM_TIMEOUT_MS = 20_000;
const DAY_MS = 86_400_000;
export const NOUS_CLOUD_LIVE_LIMIT = "This account's Live limit for today is reached.";

const sessionBody = z.object({
  language: z.enum(["el", "en", "auto"]),
  model: z.string().max(120).optional(),
  voice: z.string().max(120).nullable().optional(),
  // Technical: the box's Nous Live prompt with its memory excerpt (NOUS_LIVE_CONTEXT_CHARS) fits well inside.
  instructions: z.string().max(64_000)
}).strict();
type Ticket = { account: string; key: string; plan: GrantVoicePlan; instructions: string; expiresAt: number };

/** The account's Live refusal now, or null: the grant closed, or the account spent its cap for this UTC day. */
export async function nousCloudLiveRefusal(meter: Pick<LiveKitMeter, "open" | "byAccount">, policy: NousCloudPolicy, account: string, now = Date.now()) {
  if (!await meter.open()) return LIVEKIT_GRANT_CLOSED;
  const cap = policy.live?.usdPerDay?.[account];
  if (cap === undefined) return null;
  const spent = (await meter.byAccount(Math.floor(now / DAY_MS) * DAY_MS)).get(account)?.usd ?? 0;
  return spent >= cap ? NOUS_CLOUD_LIVE_LIMIT : null;
}

type BoxSocket = Pick<WebSocket, "readyState" | "bufferedAmount" | "send" | "close"> & { on(event: string, listener: (...args: never[]) => void): unknown };
type CascadeDeps = { gatewayUrl: string; meter: Pick<LiveKitMeter, "record">; refused: () => Promise<string | null>;
  connect?: GrantConnect; fetch?: typeof fetch; onClose?: (reason: string) => void };

/** One box voice session: LiveKit hears, the box key's model answers, LiveKit speaks; returns the stop the API's preClose calls. */
export function bridgeNousCloudLive(box: BoxSocket, ticket: Omit<Ticket, "expiresAt">, deps: CascadeDeps): () => void {
  const fetchImpl = deps.fetch ?? fetch;
  const history: Array<{ role: "user" | "assistant"; content: string }> = [];
  let turn = 0;
  const toBox = (data: string | Buffer) => { if (box.readyState === 1) box.send(data); };
  const event = (message: Record<string, unknown>) => toBox(JSON.stringify(message));
  // The grant bridge's client: what it sends goes to the box through `fromVoice`, the box's audio and our `say` reach it as messages.
  const voice = Object.assign(new EventEmitter(), {
    readyState: 1,
    get bufferedAmount() { return box.bufferedAmount; },
    send: (data: string | Buffer) => fromVoice(data),
    close: (code?: number, reason?: string) => { voice.readyState = 3; if (box.readyState <= 1) box.close(code === 1000 ? 1000 : 1011, reason); }
  });
  const tell = (message: Record<string, unknown>) => voice.emit("message", Buffer.from(JSON.stringify(message)), false);
  const fail = (message: string) => { event({ type: "error", message }); voice.emit("close"); };

  async function answer(text: string) {
    const mine = ++turn;
    tell({ type: "stop" });
    history.push({ role: "user", content: text });
    const refusal = await deps.refused().catch(() => "The Live limit could not be read.");
    if (refusal) { fail(refusal); return; }
    const response = await fetchImpl(`${deps.gatewayUrl.replace(/\/$/, "")}/pools/space/v1/chat/completions`, {
      method: "POST", signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      headers: { "content-type": "application/json", authorization: `Bearer ${ticket.key}` },
      // The Codex shape stable's own calls send (gateway-fallback.ts: store false, no output cap).
      body: JSON.stringify({ model: NOUS_CLOUD_LIVE_MODEL, store: false, messages: [{ role: "system", content: ticket.instructions }, ...history] })
    }).catch(() => null);
    const body = response?.ok ? await response.json().catch(() => null) as { choices?: Array<{ message?: { content?: string | null } }> } | null : null;
    const said = body?.choices?.[0]?.message?.content?.trim();
    if (mine !== turn) return; // the person spoke again meanwhile: the newer turn answers
    if (!said) { fail(response ? `${NOUS_CLOUD_LIVE_MODEL} gave no answer (${response.status}).` : "The Space Gateway is not reachable now."); return; }
    history.push({ role: "assistant", content: said });
    event({ type: "assistant_text", text: said });
    tell({ type: "say", text: said });
  }

  function fromVoice(data: string | Buffer) {
    if (Buffer.isBuffer(data)) { toBox(data); return; }
    const message = JSON.parse(data) as { type?: string; text?: string };
    if (message.type === "committed" && message.text) { event({ type: "user_transcript", text: message.text }); void answer(message.text); }
    else if (message.type === "tts_done") event({ type: "listening" });
  }

  box.on("message", ((data: RawData, binary: boolean) => {
    const frame = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    if (binary) { voice.emit("message", frame, true); return; }
    let message: { type?: unknown; text?: unknown } | null = null;
    try { message = JSON.parse(frame.toString("utf8")); } catch { /* not ours */ }
    // `start` carries the language the session already holds.
    if (message?.type === "text" && typeof message.text === "string" && message.text.trim()) void answer(message.text.trim());
  }) as never);
  box.on("close", (() => voice.emit("close")) as never);
  box.on("error", (() => voice.emit("error")) as never);
  return bridgeGrantVoice(voice as unknown as WebSocket, { plan: ticket.plan, ...(deps.connect ? { connect: deps.connect } : {}), ...(deps.fetch ? { fetch: deps.fetch } : {}),
    meter: (use) => void deps.meter.record({ source: "live", account: ticket.account, ...use }).catch(() => undefined),
    onClose: ({ reason }) => deps.onClose?.(reason) });
}

export function registerNousCloudLiveRoutes(app: FastifyInstance, options: { gateway: NousCloudGateway & { service: NonNullable<NousCloudGateway["service"]> };
  routeOptions: Pick<RouteShorthandOptions, "config">; websocketRouteOptions: Record<string, unknown> & { websocket: true };
  meter?: Pick<LiveKitMeter, "open" | "byAccount" | "record">; grantKeys?: () => Promise<GrantKeys>; connect?: GrantConnect; fetch?: typeof fetch; now?: () => number }) {
  const meter = options.meter ?? liveKitMeter;
  const now = options.now ?? Date.now;
  const tickets = new Map<string, Ticket>();
  const active = new Set<() => void>();
  const refused = async (account: string) => nousCloudLiveRefusal(meter, (await options.gateway.service().getSettings()).nousCloudPolicy, account, now());
  app.addHook("preClose", async () => { tickets.clear(); for (const stop of active) stop(); active.clear(); });

  app.post(NOUS_CLOUD_LIVE_SESSION_PATH, options.routeOptions, async (request, reply) => {
    const presented = readPresentedApiKey(request.headers);
    const key = await activeNousCloudKey(options.gateway, presented);
    if (!key || !presented) return reply.code(401).send({ type: "error", error: { type: "authentication_error", message: "Not an active Nous Cloud key of this SpaceApp." } });
    const body = sessionBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ type: "error", error: { type: "invalid_request_error", message: "A Live session needs language and instructions." } });
    const account = key.name.slice(NOUS_CLOUD_KEY_PREFIX.length);
    const refusal = await refused(account);
    // 403 like every box refusal (relayRefusal): the box's Live falls back to its next voice at once.
    if (refusal) return reply.code(403).send({ type: "error", error: { type: "permission_error", message: refusal } });
    const keys = await (options.grantKeys ?? readGrantKeys)();
    // LiveKit alone hears and speaks here, so every second is on the grant's meter (no Cartesia Ink for "auto").
    const planned = grantVoicePlan("livekit", body.data.model, keys.livekit ? { livekit: keys.livekit } : {}, body.data.language);
    if (!planned.plan) return reply.code(503).send({ type: "error", error: { type: "api_error", message: planned.missing } });
    const plan = { ...planned.plan, tts: { ...planned.plan.tts, voice: grantVoice(planned.plan.tts, body.data.voice) } };
    for (const [id, entry] of tickets) if (entry.expiresAt <= now()) tickets.delete(id);
    const ticket = randomBytes(32).toString("base64url");
    const expiresAt = now() + NOUS_CLOUD_LIVE_TICKET_MS;
    tickets.set(ticket, { account, key: presented, plan, instructions: body.data.instructions, expiresAt });
    return { ticket, expiresAt: new Date(expiresAt).toISOString() };
  });

  app.get(NOUS_CLOUD_LIVE_VOICE_PATH, options.websocketRouteOptions, ((box: WebSocket, request: { params: { ticket?: string } }) => {
    const id = String(request.params.ticket ?? "");
    const entry = tickets.get(id);
    tickets.delete(id);
    if (!entry || entry.expiresAt <= now()) { box.close(1008, "voice_ticket_invalid"); return; }
    const stop = bridgeNousCloudLive(box, entry, { gatewayUrl: options.gateway.url, meter, refused: () => refused(entry.account),
      ...(options.connect ? { connect: options.connect } : {}), ...(options.fetch ? { fetch: options.fetch } : {}),
      onClose: (reason) => { active.delete(stop); app.log.info({ reason, event: "nous_cloud_live_closed" }, "Nous Cloud Live closed"); } });
    active.add(stop);
  }) as never);
}
