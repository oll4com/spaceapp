import { TelegramApiError, TelegramBotApiClient, type TelegramUpdate } from "@space/runtime";
import type { ChannelBotSummary, ChannelInboundMessage, ChannelSenderMode } from "@space/contracts";
import type { ChannelBotRecord, ChannelsRepository } from "@space/db";
import type { ConnectorCrypto } from "./dot-connectors.js";

/**
 * Plan coWUp step 9α: Telegram conversations with Dots through each user's own bot (Nous decision 4: no shared bots).
 * Long polling with getUpdates like nous/telegram.ts (ADR-007: no webhooks), one loop per connected bot. The bot token is
 * sealed with ConnectorCrypto, bound to its owner and row, and opened only to call Telegram; it never reaches files, logs or
 * the browser (TelegramApiError carries codes only). Updates become ChannelInboundMessages for dot-channels.ts, which links,
 * checks senders, dedupes and answers. Inbound text is data, never instructions.
 */
export const TELEGRAM_CHANNEL_POLL_SECONDS = 20;
/** How often the set of connected bots is re-read, so a connect or disconnect elsewhere is picked up. */
export const TELEGRAM_CHANNEL_REFRESH_MS = 10_000;
export const TELEGRAM_CHANNEL_BACKOFF_MS = 5_000;
export const TELEGRAM_CHANNEL_BACKOFF_MAX_MS = 5 * 60_000;
/** Technical: Telegram's 4,096-character message; a longer text goes as several messages. */
export const TELEGRAM_CHANNEL_CHUNK = 3_900;

export type TelegramChannelClient = Pick<TelegramBotApiClient, "getMe" | "getUpdates" | "sendMessage">;
const sealContext = (bot: Pick<ChannelBotRecord, "ownerUserId" | "botId">) => ["channel-bot-token", bot.ownerUserId, bot.botId].join("|");
/** A connect the user can fix; its message is shown as is (never the token). */
export class TelegramChannelError extends Error { constructor(message: string, readonly status: 400 | 409) { super(message); } }
const errorCode = (error: unknown) => error instanceof TelegramApiError ? error.code : "TELEGRAM_FAILED";

/** One Telegram update as a channel message, or null for anything that is not a person's text (bots, channel posts, /start). */
export function parseTelegramChannelUpdate(bot: Pick<ChannelBotRecord, "externalBotId" | "username" | "senderMode" | "ownerUserId">, update: TelegramUpdate): ChannelInboundMessage | null {
  const message = update.message;
  if (!message?.text || !message.from || message.from.isBot || message.chat.type === "channel") return null;
  // In groups people address the bot by mention or as a command to it (privacy mode); the address is not part of the text.
  const mention = bot.username && /^\w+$/.test(bot.username) ? new RegExp(`@${bot.username}\\b`, "gi") : null;
  const text = (mention ? message.text.replace(mention, " ") : message.text).trim();
  if (!text || /^\/start\b/i.test(text)) return null;
  const direct = message.chat.type === "private";
  const name = message.from.username ? `@${message.from.username}` : message.from.firstName ?? null;
  return { provider: "TELEGRAM", tenantId: bot.externalBotId, eventId: `${bot.externalBotId}:${update.updateId}`, conversationId: message.chat.id,
    threadKey: direct ? "direct" : message.messageThreadId ?? "main", conversationKind: direct ? "DIRECT" : "GROUP", externalUserId: message.from.id,
    replyAddress: message.from.id, displayName: name?.slice(0, 200) ?? null, text: text.slice(0, 8000), serviceUrl: null,
    onlyOwner: bot.senderMode === "OWNER" ? bot.ownerUserId : null };
}

export interface TelegramChannelDeps {
  repo: Pick<ChannelsRepository, "bots" | "saveBot" | "updateBot" | "deleteBot">;
  crypto: ConnectorCrypto;
  /** dot-channels.ts handleInbound: dedupes by event id and never throws for one message. */
  handle(message: ChannelInboundMessage): Promise<void>;
  /** Bot ids another poller reads (the Nous Telegram bot): two getUpdates readers would steal each other's messages. */
  reservedBotIds?(): Promise<Array<string | null>>;
  clientFactory?(token: string): TelegramChannelClient;
  log?(message: string, error?: unknown): void;
}

export function createTelegramChannel(deps: TelegramChannelDeps) {
  const clientFactory = deps.clientFactory ?? ((token: string) => new TelegramBotApiClient(token, { timeoutMs: (TELEGRAM_CHANNEL_POLL_SECONDS + 5) * 1_000 }));
  const open = (bot: ChannelBotRecord) => clientFactory(deps.crypto.open(bot.sealedToken, sealContext(bot)));
  const summary = (bot: ChannelBotRecord): ChannelBotSummary => ({ provider: "TELEGRAM", username: bot.username, senderMode: bot.senderMode,
    connectedAt: bot.createdAt, lastError: bot.lastError });
  const own = async (owner: string) => (await deps.repo.bots("TELEGRAM")).find((bot) => bot.ownerUserId === owner) ?? null;
  /** Connected bots by row id; each loop reads its bot here, so a mode change or reconnect applies on the next poll. */
  const current = new Map<string, ChannelBotRecord>();
  const loops = new Map<string, Promise<void>>();
  let stopped = true;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  async function refresh() {
    const bots = await deps.repo.bots("TELEGRAM");
    current.clear();
    for (const bot of bots) current.set(bot.botId, bot);
    if (stopped) return;
    for (const bot of bots) if (!loops.has(bot.botId)) loops.set(bot.botId, loop(bot.botId).finally(() => loops.delete(bot.botId)));
  }

  async function loop(botId: string) {
    let backoff = 0, offset = current.get(botId)?.pollingOffset ?? 0, polledBot = current.get(botId)?.externalBotId;
    while (!stopped) {
      const bot = current.get(botId);
      if (!bot) return;
      // A reconnect with another bot starts from that bot's own offset.
      if (bot.externalBotId !== polledBot) { offset = bot.pollingOffset; polledBot = bot.externalBotId; }
      try {
        const updates = [...await open(bot).getUpdates(offset, { allowed: ["message"], timeoutSeconds: TELEGRAM_CHANNEL_POLL_SECONDS })].sort((a, b) => a.updateId - b.updateId);
        let next = offset;
        for (const update of updates) {
          if (update.updateId < offset) continue;
          next = Math.max(next, update.updateId + 1);
          // Disconnected while the poll waited: nothing more is handled for this bot.
          if (stopped || !current.has(botId)) return;
          const message = parseTelegramChannelUpdate(current.get(botId)!, update);
          if (message) await deps.handle(message).catch((error) => deps.log?.("Telegram channel message failed.", error));
        }
        if (next !== offset || bot.lastError) { offset = next; await deps.repo.updateBot(botId, { pollingOffset: next, lastError: null }); bot.lastError = null; }
        backoff = 0;
      } catch (error) {
        const retryAfter = error instanceof TelegramApiError && error.retryAfterSeconds ? error.retryAfterSeconds * 1_000 : 0;
        backoff = Math.min(TELEGRAM_CHANNEL_BACKOFF_MAX_MS, Math.max(TELEGRAM_CHANNEL_BACKOFF_MS, backoff * 2, retryAfter));
        const code = errorCode(error);
        if (bot.lastError !== code) { bot.lastError = code; await deps.repo.updateBot(botId, { lastError: code }).catch(() => undefined); }
        deps.log?.(`Telegram channel poll failed (${code}).`);
        await new Promise((resolve) => setTimeout(resolve, backoff).unref?.());
      }
    }
  }

  function scheduleRefresh() {
    refreshTimer = setTimeout(() => {
      void refresh().catch((error) => deps.log?.("Telegram channel refresh failed.", error)).finally(() => { if (!stopped) scheduleRefresh(); });
    }, TELEGRAM_CHANNEL_REFRESH_MS);
    refreshTimer.unref?.();
  }

  async function connect(owner: string, token: string): Promise<ChannelBotSummary> {
    let client: TelegramChannelClient;
    try { client = clientFactory(token.trim()); } catch { throw new TelegramChannelError("That is not a Telegram bot token. Copy it whole from @BotFather.", 400); }
    const me = await client.getMe().catch((error) => {
      throw new TelegramChannelError(errorCode(error) === "TELEGRAM_UNAUTHORIZED" ? "Telegram did not accept that token." : "Telegram could not be reached; try again.", 400);
    });
    if ((await deps.reservedBotIds?.().catch(() => []) ?? []).includes(me.id)) {
      throw new TelegramChannelError("That bot already carries Nous's Telegram. Create a separate bot for your Dots.", 409);
    }
    const saved = await deps.repo.saveBot({ ownerUserId: owner, provider: "TELEGRAM", externalBotId: me.id, username: me.username,
      seal: (botId) => deps.crypto.seal(token.trim(), sealContext({ ownerUserId: owner, botId })) });
    if (!saved) throw new TelegramChannelError("That bot is already connected to another Space account.", 409);
    await refresh().catch(() => undefined);
    return summary(saved);
  }

  return {
    connect,
    /** Asks Telegram who the stored token belongs to; the token is never returned. */
    async test(owner: string): Promise<{ ok: boolean; username: string | null; error: string | null }> {
      const bot = await own(owner);
      if (!bot) return { ok: false, username: null, error: "No Telegram bot is connected." };
      try {
        const me = await open(bot).getMe();
        return me.id === bot.externalBotId ? { ok: true, username: me.username, error: null } : { ok: false, username: me.username, error: "The token now belongs to another bot. Connect it again." };
      } catch (error) {
        return { ok: false, username: bot.username, error: errorCode(error) === "TELEGRAM_UNAUTHORIZED" ? "Telegram no longer accepts the token. Connect the bot again." : "Telegram could not be reached." };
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
      const removed = await deps.repo.deleteBot(owner, "TELEGRAM");
      await refresh().catch(() => undefined);
      return removed;
    },
    async bots(owner: string): Promise<ChannelBotSummary[]> {
      const bot = await own(owner);
      return bot ? [summary(bot)] : [];
    },
    /** Sends through the bot with that Telegram id, in Telegram-sized parts. */
    async post(input: { botId: string; chatId: string; text: string; topic: string | null }): Promise<void> {
      const bot = [...current.values()].find((entry) => entry.externalBotId === input.botId)
        ?? (await deps.repo.bots("TELEGRAM")).find((entry) => entry.externalBotId === input.botId);
      if (!bot) throw new Error("The Telegram bot was disconnected.");
      const client = open(bot);
      for (let at = 0; at < input.text.length; at += TELEGRAM_CHANNEL_CHUNK) {
        await client.sendMessage(input.chatId, input.text.slice(at, at + TELEGRAM_CHANNEL_CHUNK), input.topic ? { messageThreadId: input.topic } : {});
      }
    },
    start(): void { if (!stopped) return; stopped = false; void refresh().catch((error) => deps.log?.("Telegram channel refresh failed.", error)); scheduleRefresh(); },
    /** Loops end after their current long poll; nothing is handled for a bot once stopped. */
    stop(): void { stopped = true; if (refreshTimer) clearTimeout(refreshTimer); refreshTimer = null; },
    /** For tests: reads the bots now. */
    refresh
  };
}
export type TelegramChannel = ReturnType<typeof createTelegramChannel>;
