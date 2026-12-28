import type { ChannelBotSummary, ChannelInboundMessage, ChannelSenderMode } from "@space/contracts";
import type { ChannelBotRecord, ChannelsRepository } from "@space/db";
import type { ConnectorCrypto } from "./dot-connectors.js";

/**
 * Plan coWUp step 9β: Discord conversations with Dots through each user's own bot (Nous decision 4: no shared bots), the twin
 * of channel-telegram.ts. Inbound through the Discord Gateway (an outbound WebSocket, so no inbound port), one connection per
 * connected bot; outbound through Discord's REST API. The bot token is sealed with ConnectorCrypto, bound to its owner and row,
 * and opened only to call Discord; it never reaches files, logs or the browser (DiscordApiError carries codes only). Messages
 * become ChannelInboundMessages for dot-channels.ts, which links, checks senders, dedupes and answers. Inbound text is data.
 */
export const DISCORD_API = "https://discord.com/api/v10";
export const DISCORD_GATEWAY_URL = "wss://gateway.discord.gg/?v=10&encoding=json";

/** CodeQL 1402: the resume host arrives in a Gateway payload, so only Discord's own wss hosts are dialled; anything else reconnects fresh. */
export function discordResumeUrl(value: unknown): string | null {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "wss:" && /(^|\.)discord\.gg$/.test(url.hostname) ? `wss://${url.hostname}` : null;
}
/** GUILD_MESSAGES | DIRECT_MESSAGES only: without the privileged MESSAGE_CONTENT intent Discord sends text only for DMs and mentions of the bot. */
export const DISCORD_INTENTS = (1 << 9) | (1 << 12);
export const DISCORD_CHANNEL_REFRESH_MS = 10_000;
export const DISCORD_CHANNEL_BACKOFF_MS = 5_000;
export const DISCORD_CHANNEL_BACKOFF_MAX_MS = 5 * 60_000;
/** Technical: Discord's 2,000-character message; a longer text goes as several messages. */
export const DISCORD_CHANNEL_CHUNK = 1_900;
/** Gateway close codes that no reconnect fixes (bad token, bad intents or version): the bot waits for a new token. */
const FATAL_CLOSE_CODES = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

export class DiscordApiError extends Error { constructor(readonly code: string, readonly retryAfterSeconds = 0) { super(code); } }
/** A connect the user can fix; its message is shown as is (never the token). */
export class DiscordChannelError extends Error { constructor(message: string, readonly status: 400 | 409) { super(message); } }
const errorCode = (error: unknown) => error instanceof DiscordApiError ? error.code : "DISCORD_FAILED";

export interface DiscordRestClient {
  me(): Promise<{ id: string; username: string | null }>;
  send(channelId: string, text: string): Promise<void>;
  /** The DM channel with a user (Discord creates it once and returns the same one after). */
  openDirect(userId: string): Promise<string>;
}
export function createDiscordRest(token: string, fetchImpl: typeof fetch = fetch): DiscordRestClient {
  async function call<T>(path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${DISCORD_API}${path}`, { method: body === undefined ? "GET" : "POST", signal: AbortSignal.timeout(15_000),
        headers: { authorization: `Bot ${token}`, "content-type": "application/json", "user-agent": "DiscordBot (https://spaceapp.dev, 1)" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new DiscordApiError("DISCORD_UNREACHABLE"); }
    if (response.status === 401) throw new DiscordApiError("DISCORD_UNAUTHORIZED");
    if (response.status === 429) {
      const retry = Number((await response.json().catch(() => ({})) as { retry_after?: number }).retry_after) || 1;
      throw new DiscordApiError("DISCORD_RATE_LIMITED", retry);
    }
    if (!response.ok) throw new DiscordApiError(`DISCORD_HTTP_${response.status}`);
    return await response.json() as T;
  }
  return {
    async me() { const user = await call<{ id: string; username?: string }>("/users/@me"); return { id: String(user.id), username: user.username ?? null }; },
    async send(channelId, text) { await call(`/channels/${encodeURIComponent(channelId)}/messages`, { content: text, allowed_mentions: { parse: [] } }); },
    async openDirect(userId) { return String((await call<{ id: string }>("/users/@me/channels", { recipient_id: userId })).id); }
  };
}

/** The part of a WebSocket the Gateway uses; the platform's WebSocket by default. */
export interface DiscordSocket {
  send(data: string): void;
  close(code?: number): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
}
interface DiscordMessage {
  id: string; channel_id: string; guild_id?: string; type?: number; content?: string;
  author?: { id: string; username?: string; global_name?: string | null; bot?: boolean }; mentions?: Array<{ id: string }>;
}

/** One MESSAGE_CREATE as a channel message, or null for bots, system messages and server messages that do not mention the bot. */
export function parseDiscordChannelMessage(bot: Pick<ChannelBotRecord, "externalBotId" | "senderMode" | "ownerUserId">, message: DiscordMessage): ChannelInboundMessage | null {
  if (!message.author || message.author.bot || typeof message.content !== "string" || ![0, 19, undefined].includes(message.type)) return null;
  const direct = !message.guild_id;
  if (!direct && !(message.mentions ?? []).some((user) => user.id === bot.externalBotId)) return null;
  const text = message.content.replace(new RegExp(`<@!?${bot.externalBotId.replace(/\D/g, "")}>`, "g"), " ").trim();
  if (!text) return null;
  const name = message.author.global_name ?? message.author.username ?? null;
  return { provider: "DISCORD", tenantId: bot.externalBotId, eventId: `${bot.externalBotId}:${message.id}`, conversationId: message.channel_id,
    threadKey: direct ? "direct" : "main", conversationKind: direct ? "DIRECT" : "GROUP", externalUserId: message.author.id,
    replyAddress: message.author.id, displayName: name?.slice(0, 200) ?? null, text: text.slice(0, 8000), serviceUrl: null,
    onlyOwner: bot.senderMode === "OWNER" ? bot.ownerUserId : null };
}

export interface DiscordChannelDeps {
  repo: Pick<ChannelsRepository, "bots" | "saveBot" | "updateBot" | "deleteBot">;
  crypto: ConnectorCrypto;
  /** dot-channels.ts handleInbound: dedupes by event id and never throws for one message. */
  handle(message: ChannelInboundMessage): Promise<void>;
  restFactory?(token: string): DiscordRestClient;
  socketFactory?(url: string): DiscordSocket;
  log?(message: string, error?: unknown): void;
}

export function createDiscordChannel(deps: DiscordChannelDeps) {
  const restFactory = deps.restFactory ?? ((token: string) => createDiscordRest(token));
  const socketFactory = deps.socketFactory ?? ((url: string) => new WebSocket(url) as unknown as DiscordSocket);
  const sealContext = (bot: Pick<ChannelBotRecord, "ownerUserId" | "botId">) => ["channel-bot-token", bot.ownerUserId, bot.botId].join("|");
  const token = (bot: ChannelBotRecord) => deps.crypto.open(bot.sealedToken, sealContext(bot));
  const summary = (bot: ChannelBotRecord): ChannelBotSummary => ({ provider: "DISCORD", username: bot.username, senderMode: bot.senderMode,
    connectedAt: bot.createdAt, lastError: bot.lastError });
  const own = async (owner: string) => (await deps.repo.bots("DISCORD")).find((bot) => bot.ownerUserId === owner) ?? null;
  const current = new Map<string, ChannelBotRecord>();
  /** One Gateway connection per bot row, kept by the sealed token it was opened with: a new token opens a new one. */
  const connections = new Map<string, { sealedToken: string; stop(): void }>();
  let stopped = true;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  async function setError(botId: string, code: string | null) {
    const bot = current.get(botId);
    if (!bot || bot.lastError === code) return;
    bot.lastError = code;
    await deps.repo.updateBot(botId, { lastError: code }).catch(() => undefined);
  }

  /** Hello → Identify (or Resume), heartbeats, Dispatch; reconnects with backoff and resumes where Discord allows. */
  function gateway(botId: string) {
    let seq: number | null = null, sessionId: string | null = null, resumeUrl: string | null = null, backoff = 0, ended = false;
    let socket: DiscordSocket | null = null, beat: ReturnType<typeof setInterval> | null = null, retry: ReturnType<typeof setTimeout> | null = null;
    const send = (ws: DiscordSocket, payload: unknown) => { try { ws.send(JSON.stringify(payload)); } catch { /* the close handler reconnects */ } };
    function open() {
      const bot = current.get(botId);
      if (ended || stopped || !bot) return;
      const resuming = Boolean(sessionId && resumeUrl);
      const ws = socketFactory(resuming ? `${resumeUrl}/?v=10&encoding=json` : DISCORD_GATEWAY_URL);
      socket = ws;
      let acked = true;
      ws.onmessage = (event) => {
        let payload: { op: number; d: unknown; s?: number | null; t?: string | null };
        try { payload = JSON.parse(String(event.data)); } catch { return; }
        if (typeof payload.s === "number") seq = payload.s;
        if (payload.op === 10) {
          const asked = Number((payload.d as { heartbeat_interval?: number })?.heartbeat_interval);
          // CodeQL 1401: Discord sends ~41 s; a value outside 1 s-5 min is not trusted as a timer length.
          const interval = asked >= 1_000 && asked <= 300_000 ? asked : 41_250;
          if (beat) clearInterval(beat);
          // No ack since the last beat means a zombie connection: close it and resume.
          beat = setInterval(() => { if (!acked) { ws.close(4000); return; } acked = false; send(ws, { op: 1, d: seq }); }, interval);
          beat.unref?.();
          const secret = token(current.get(botId) ?? bot);
          send(ws, resuming ? { op: 6, d: { token: secret, session_id: sessionId, seq } }
            : { op: 2, d: { token: secret, intents: DISCORD_INTENTS, properties: { os: "linux", browser: "space", device: "space" } } });
        } else if (payload.op === 11) acked = true;
        else if (payload.op === 1) send(ws, { op: 1, d: seq });
        else if (payload.op === 7) ws.close(4000);
        else if (payload.op === 9) { if (!payload.d) { sessionId = null; seq = null; } ws.close(4000); }
        else if (payload.op === 0 && payload.t === "READY") {
          const ready = payload.d as { session_id?: string; resume_gateway_url?: string };
          sessionId = ready.session_id ?? null; resumeUrl = discordResumeUrl(ready.resume_gateway_url); backoff = 0;
          void setError(botId, null);
        } else if (payload.op === 0 && payload.t === "RESUMED") backoff = 0;
        else if (payload.op === 0 && payload.t === "MESSAGE_CREATE") {
          const latest = current.get(botId);
          const message = latest ? parseDiscordChannelMessage(latest, payload.d as DiscordMessage) : null;
          if (message) void deps.handle(message).catch((error) => deps.log?.("Discord channel message failed.", error));
        }
      };
      ws.onclose = (event) => {
        if (beat) clearInterval(beat);
        beat = null; socket = null;
        if (ended || stopped || !current.has(botId)) return;
        if (FATAL_CLOSE_CODES.has(event.code)) {
          void setError(botId, `DISCORD_CLOSE_${event.code}`);
          deps.log?.(`Discord channel gateway refused the bot (${event.code}); it waits for a new token.`);
          return;
        }
        // Invalid sequence or a timed-out session start over with a new Identify.
        if (event.code === 4007 || event.code === 4009) { sessionId = null; seq = null; }
        backoff = Math.min(DISCORD_CHANNEL_BACKOFF_MAX_MS, Math.max(DISCORD_CHANNEL_BACKOFF_MS, backoff * 2));
        retry = setTimeout(open, backoff);
        retry.unref?.();
      };
    }
    open();
    return { stop() { ended = true; if (beat) clearInterval(beat); if (retry) clearTimeout(retry); socket?.close(1000); socket = null; } };
  }

  async function refresh() {
    const bots = await deps.repo.bots("DISCORD");
    current.clear();
    for (const bot of bots) current.set(bot.botId, bot);
    for (const [botId, connection] of connections) {
      if (stopped || current.get(botId)?.sealedToken !== connection.sealedToken) { connection.stop(); connections.delete(botId); }
    }
    if (stopped) return;
    for (const bot of bots) if (!connections.has(bot.botId)) connections.set(bot.botId, { sealedToken: bot.sealedToken, ...gateway(bot.botId) });
  }

  function scheduleRefresh() {
    refreshTimer = setTimeout(() => {
      void refresh().catch((error) => deps.log?.("Discord channel refresh failed.", error)).finally(() => { if (!stopped) scheduleRefresh(); });
    }, DISCORD_CHANNEL_REFRESH_MS);
    refreshTimer.unref?.();
  }

  async function connect(owner: string, rawToken: string): Promise<ChannelBotSummary> {
    // format: http-header
    const secret = rawToken.trim().replace(/^Bot\s+/i, "");
    const me = await restFactory(secret).me().catch((error) => {
      throw new DiscordChannelError(errorCode(error) === "DISCORD_UNAUTHORIZED" ? "Discord did not accept that token." : "Discord could not be reached; try again.", 400);
    });
    const saved = await deps.repo.saveBot({ ownerUserId: owner, provider: "DISCORD", externalBotId: me.id, username: me.username,
      seal: (botId) => deps.crypto.seal(secret, sealContext({ ownerUserId: owner, botId })) });
    if (!saved) throw new DiscordChannelError("That bot is already connected to another Space account.", 409);
    await refresh().catch(() => undefined);
    return summary(saved);
  }

  return {
    connect,
    /** Asks Discord who the stored token belongs to; the token is never returned. */
    async test(owner: string): Promise<{ ok: boolean; username: string | null; error: string | null }> {
      const bot = await own(owner);
      if (!bot) return { ok: false, username: null, error: "No Discord bot is connected." };
      try {
        const me = await restFactory(token(bot)).me();
        return me.id === bot.externalBotId ? { ok: true, username: me.username, error: null } : { ok: false, username: me.username, error: "The token now belongs to another bot. Connect it again." };
      } catch (error) {
        return { ok: false, username: bot.username, error: errorCode(error) === "DISCORD_UNAUTHORIZED" ? "Discord no longer accepts the token. Connect the bot again." : "Discord could not be reached." };
      }
    },
    async setSenderMode(owner: string, senderMode: ChannelSenderMode): Promise<ChannelBotSummary | null> {
      const bot = await own(owner);
      if (!bot) return null;
      await deps.repo.updateBot(bot.botId, { senderMode });
      await refresh().catch(() => undefined);
      return summary({ ...bot, senderMode });
    },
    async disconnect(owner: string): Promise<boolean> {
      const removed = await deps.repo.deleteBot(owner, "DISCORD");
      await refresh().catch(() => undefined);
      return removed;
    },
    async bots(owner: string): Promise<ChannelBotSummary[]> {
      const bot = await own(owner);
      return bot ? [summary(bot)] : [];
    },
    /** Sends through the bot with that Discord id into a channel, or to a user's DM, in Discord-sized parts. */
    async post(input: { botId: string; channelId?: string; userId?: string; text: string }): Promise<void> {
      const bot = [...current.values()].find((entry) => entry.externalBotId === input.botId)
        ?? (await deps.repo.bots("DISCORD")).find((entry) => entry.externalBotId === input.botId);
      if (!bot) throw new Error("The Discord bot was disconnected.");
      const rest = restFactory(token(bot));
      const channelId = input.channelId ?? await rest.openDirect(input.userId ?? "");
      for (let at = 0; at < input.text.length; at += DISCORD_CHANNEL_CHUNK) await rest.send(channelId, input.text.slice(at, at + DISCORD_CHANNEL_CHUNK));
    },
    start(): void { if (!stopped) return; stopped = false; void refresh().catch((error) => deps.log?.("Discord channel refresh failed.", error)); scheduleRefresh(); },
    stop(): void { stopped = true; if (refreshTimer) clearTimeout(refreshTimer); refreshTimer = null; for (const connection of connections.values()) connection.stop(); connections.clear(); },
    /** For tests: reads the bots now. */
    refresh
  };
}
export type DiscordChannel = ReturnType<typeof createDiscordChannel>;
