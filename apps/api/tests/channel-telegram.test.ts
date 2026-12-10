import { afterEach, describe, expect, it, vi } from "vitest";
import { TelegramApiError, type TelegramUpdate } from "@space/runtime";
import type { ChannelBotRecord } from "@space/db";
import { createTelegramChannel, parseTelegramChannelUpdate, TelegramChannelError, type TelegramChannelClient } from "../src/channel-telegram.js";
import { createConnectorCrypto } from "../src/dot-connectors.js";

const TOKEN = "123456789:AAH-secret-token-value-for-tests_xyz";
const bot = { externalBotId: "777", username: "orbit_dots_bot", senderMode: "OWNER" as const, ownerUserId: "user:1" };
const update = (id: number, message: Partial<NonNullable<TelegramUpdate["message"]>>): TelegramUpdate =>
  ({ updateId: id, message: { text: "hi", chat: { id: "42", type: "private" }, from: { id: "42", isBot: false, username: "maria" }, ...message } });

function memoryBots() {
  const rows: ChannelBotRecord[] = [];
  return {
    rows,
    repo: {
      bots: vi.fn(async () => rows.map((row) => ({ ...row }))),
      saveBot: vi.fn(async (input: Parameters<import("@space/db").ChannelsRepository["saveBot"]>[0]) => {
        if (rows.some((row) => row.externalBotId === input.externalBotId && row.ownerUserId !== input.ownerUserId)) return null;
        const at = new Date().toISOString(), botId = `channel_bot:${"a".repeat(32)}`;
        const row: ChannelBotRecord = { botId, ownerUserId: input.ownerUserId, provider: "TELEGRAM", externalBotId: input.externalBotId, username: input.username,
          sealedToken: input.seal(botId), senderMode: "OWNER", pollingOffset: 0, lastError: null, createdAt: at, updatedAt: at };
        rows.splice(0, rows.length, row);
        return row;
      }),
      updateBot: vi.fn(async (botId: string, patch: Partial<ChannelBotRecord>) => { Object.assign(rows.find((row) => row.botId === botId) ?? {}, patch); }),
      deleteBot: vi.fn(async () => rows.splice(0).length === 1)
    }
  };
}
const crypto = createConnectorCrypto({ key: "k".repeat(48), legacySecrets: [] });
afterEach(() => { vi.useRealTimers(); });

describe("parseTelegramChannelUpdate", () => {
  it("reads a person's direct and group text, strips the bot's mention and skips bots, channel posts and /start", () => {
    expect(parseTelegramChannelUpdate(bot, update(5, {}))).toEqual({ provider: "TELEGRAM", tenantId: "777", eventId: "777:5", conversationId: "42",
      threadKey: "direct", conversationKind: "DIRECT", externalUserId: "42", replyAddress: "42", displayName: "@maria", text: "hi", serviceUrl: null, onlyOwner: "user:1" });
    expect(parseTelegramChannelUpdate({ ...bot, senderMode: "LINKED" }, update(6, { text: "@orbit_dots_bot Orbit: plan", chat: { id: "-100", type: "supergroup" }, messageThreadId: "9" })))
      .toMatchObject({ conversationKind: "GROUP", conversationId: "-100", threadKey: "9", text: "Orbit: plan", onlyOwner: null });
    expect(parseTelegramChannelUpdate(bot, update(7, { from: { id: "1", isBot: true } }))).toBeNull();
    expect(parseTelegramChannelUpdate(bot, update(8, { chat: { id: "-1", type: "channel" } }))).toBeNull();
    expect(parseTelegramChannelUpdate(bot, update(9, { text: "/start" }))).toBeNull();
  });
});

describe("Telegram channel bots", () => {
  it("seals the token, never logs or returns it, refuses the Nous bot and a bot another user connected", async () => {
    const memory = memoryBots(), log = vi.fn();
    const client = { getMe: vi.fn(async () => ({ id: "777", isBot: true as const, firstName: "Orbit", username: "orbit_dots_bot" })), getUpdates: vi.fn(async () => []), sendMessage: vi.fn(async () => ({ messageId: "1" })) };
    const factory = vi.fn<(token: string) => TelegramChannelClient>(() => client as TelegramChannelClient);
    const channel = createTelegramChannel({ repo: memory.repo, crypto, handle: vi.fn(), clientFactory: factory, log, reservedBotIds: async () => ["555"] });
    const summary = await channel.connect("user:1", ` ${TOKEN} `);
    expect(summary).toEqual({ provider: "TELEGRAM", username: "orbit_dots_bot", senderMode: "OWNER", connectedAt: expect.any(String), lastError: null });
    expect(JSON.stringify(summary)).not.toContain(TOKEN);
    expect(memory.rows[0]!.sealedToken).not.toContain(TOKEN);
    expect(crypto.open(memory.rows[0]!.sealedToken, `channel-bot-token|user:1|${memory.rows[0]!.botId}`)).toBe(TOKEN);
    // Bound to its owner and row: copied to another user's record it never opens.
    expect(() => crypto.open(memory.rows[0]!.sealedToken, `channel-bot-token|user:2|${memory.rows[0]!.botId}`)).toThrow();
    await channel.post({ botId: "777", chatId: "42", text: "x".repeat(5000), topic: null });
    expect(client.sendMessage).toHaveBeenCalledTimes(2);
    expect(factory).toHaveBeenLastCalledWith(TOKEN);
    await expect(channel.connect("user:2", TOKEN)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/another Space account/) });
    client.getMe.mockResolvedValueOnce({ id: "555", isBot: true, firstName: "Nous", username: "nous_bot" });
    await expect(channel.connect("user:1", TOKEN)).rejects.toBeInstanceOf(TelegramChannelError);
    client.getMe.mockRejectedValueOnce(new TelegramApiError("TELEGRAM_UNAUTHORIZED", 401, null, true));
    await expect(channel.connect("user:1", TOKEN)).rejects.toMatchObject({ status: 400, message: "Telegram did not accept that token." });
    await expect(channel.test("user:1")).resolves.toEqual({ ok: true, username: "orbit_dots_bot", error: null });
    await expect(channel.setSenderMode("user:1", "LINKED")).resolves.toMatchObject({ senderMode: "LINKED" });
    await expect(channel.disconnect("user:1")).resolves.toBe(true);
    await expect(channel.bots("user:1")).resolves.toEqual([]);
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });

  it("long-polls each bot from its stored offset, hands messages on, and recovers after a failed poll", async () => {
    vi.useFakeTimers();
    const memory = memoryBots();
    const handled: string[] = [];
    const getUpdates = vi.fn<(offset: number) => Promise<TelegramUpdate[]>>()
      .mockRejectedValueOnce(new TelegramApiError("TELEGRAM_UPSTREAM_UNAVAILABLE", 502))
      .mockResolvedValueOnce([update(11, { text: "Orbit: one" }), update(10, { text: "late" })])
      .mockImplementation(async () => { channel.stop(); return []; });
    const client = { getMe: vi.fn(async () => ({ id: "777", isBot: true as const, firstName: "Orbit", username: "orbit_dots_bot" })), getUpdates, sendMessage: vi.fn() };
    const log = vi.fn();
    const channel: ReturnType<typeof createTelegramChannel> = createTelegramChannel({ repo: memory.repo, crypto, clientFactory: () => client as unknown as TelegramChannelClient, log,
      handle: async (message) => { handled.push(message.text); } });
    await channel.connect("user:1", TOKEN);
    memory.rows[0]!.pollingOffset = 10;
    channel.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(getUpdates).toHaveBeenNthCalledWith(1, 10, expect.objectContaining({ allowed: ["message"] }));
    expect(memory.rows[0]!.lastError).toBe("TELEGRAM_UPSTREAM_UNAVAILABLE");
    expect(log).toHaveBeenCalledWith("Telegram channel poll failed (TELEGRAM_UPSTREAM_UNAVAILABLE).");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(handled).toEqual(["late", "Orbit: one"]);
    expect(memory.rows[0]).toMatchObject({ pollingOffset: 12, lastError: null });
    expect(getUpdates).toHaveBeenLastCalledWith(12, expect.anything());
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });
});
