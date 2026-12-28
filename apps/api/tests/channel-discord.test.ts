import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChannelBotRecord } from "@space/db";
import { createDiscordChannel, DISCORD_INTENTS, discordResumeUrl, DiscordApiError, DiscordChannelError, parseDiscordChannelMessage, type DiscordRestClient, type DiscordSocket } from "../src/channel-discord.js";
import { createConnectorCrypto } from "../src/dot-connectors.js";

const TOKEN = "MTIzNDU2Nzg5MDEyMzQ1Njc4.Gabcde.discord-secret-token-for-tests";
const bot = { externalBotId: "900", senderMode: "OWNER" as const, ownerUserId: "user:1" };
const dm = { id: "1", channel_id: "dm-42", type: 0, content: "hi", author: { id: "42", username: "maria", global_name: "Maria" } };

function memoryBots() {
  const rows: ChannelBotRecord[] = [];
  return {
    rows,
    repo: {
      bots: vi.fn(async () => rows.map((row) => ({ ...row }))),
      saveBot: vi.fn(async (input: Parameters<import("@space/db").ChannelsRepository["saveBot"]>[0]) => {
        if (rows.some((row) => row.externalBotId === input.externalBotId && row.ownerUserId !== input.ownerUserId)) return null;
        const at = new Date().toISOString(), botId = `channel_bot:${"b".repeat(32)}`;
        const row: ChannelBotRecord = { botId, ownerUserId: input.ownerUserId, provider: "DISCORD", externalBotId: input.externalBotId, username: input.username,
          sealedToken: input.seal(botId), senderMode: "OWNER", pollingOffset: 0, lastError: null, createdAt: at, updatedAt: at };
        rows.splice(0, rows.length, row);
        return row;
      }),
      updateBot: vi.fn(async (botId: string, patch: Partial<ChannelBotRecord>) => { Object.assign(rows.find((row) => row.botId === botId) ?? {}, patch); }),
      deleteBot: vi.fn(async () => rows.splice(0).length === 1)
    }
  };
}
function fakeSockets() {
  const opened: Array<{ url: string; socket: DiscordSocket & { sent: Array<{ op: number; d: unknown }>; closed: number | null } }> = [];
  const factory = (url: string) => {
    const socket = { sent: [] as Array<{ op: number; d: unknown }>, closed: null as number | null, onmessage: null, onclose: null,
      send(data: string) { this.sent.push(JSON.parse(data)); }, close(code = 1000) { this.closed = code; } } as DiscordSocket & { sent: Array<{ op: number; d: unknown }>; closed: number | null };
    opened.push({ url, socket });
    return socket;
  };
  const push = (index: number, payload: unknown) => opened[index]!.socket.onmessage?.({ data: JSON.stringify(payload) });
  return { opened, factory, push };
}
const crypto = createConnectorCrypto({ key: "k".repeat(48), legacySecrets: [] });
afterEach(() => { vi.useRealTimers(); });

describe("parseDiscordChannelMessage", () => {
  it("reads DMs and server messages that mention the bot, strips the mention, skips bots and unaddressed server messages", () => {
    expect(parseDiscordChannelMessage(bot, dm)).toEqual({ provider: "DISCORD", tenantId: "900", eventId: "900:1", conversationId: "dm-42", threadKey: "direct",
      conversationKind: "DIRECT", externalUserId: "42", replyAddress: "42", displayName: "Maria", text: "hi", serviceUrl: null, onlyOwner: "user:1" });
    expect(parseDiscordChannelMessage({ ...bot, senderMode: "LINKED" }, { ...dm, id: "2", guild_id: "g", channel_id: "c", content: "<@900> Orbit: plan", mentions: [{ id: "900" }] }))
      .toMatchObject({ conversationKind: "GROUP", conversationId: "c", threadKey: "main", text: "Orbit: plan", onlyOwner: null });
    expect(parseDiscordChannelMessage(bot, { ...dm, guild_id: "g", content: "Orbit: plan" })).toBeNull();
    expect(parseDiscordChannelMessage(bot, { ...dm, author: { id: "1", bot: true } })).toBeNull();
    expect(parseDiscordChannelMessage(bot, { ...dm, type: 7 })).toBeNull();
  });
});

describe("discordResumeUrl", () => {
  it("keeps only Discord's own wss hosts, without path or query", () => {
    expect(discordResumeUrl("wss://gateway-us-east1-b.discord.gg/x?y=1")).toBe("wss://gateway-us-east1-b.discord.gg");
    for (const url of ["wss://evil.example", "ws://gateway.discord.gg", "wss://discord.gg.evil.example", "wss://notdiscord.gg", "not a url", undefined]) expect(discordResumeUrl(url)).toBeNull();
  });
});

describe("Discord channel bots", () => {
  it("seals the token, never returns it, refuses a bad token and a bot another user connected, sends in parts and to DMs", async () => {
    const memory = memoryBots();
    const rest = { me: vi.fn(async () => ({ id: "900", username: "orbit" })), send: vi.fn(async () => undefined), openDirect: vi.fn(async () => "dm-42") };
    const channel = createDiscordChannel({ repo: memory.repo, crypto, handle: vi.fn(), restFactory: () => rest as DiscordRestClient, socketFactory: fakeSockets().factory });
    const summary = await channel.connect("user:1", `Bot ${TOKEN}`);
    expect(summary).toEqual({ provider: "DISCORD", username: "orbit", senderMode: "OWNER", connectedAt: expect.any(String), lastError: null });
    expect(JSON.stringify(summary)).not.toContain(TOKEN);
    expect(memory.rows[0]!.sealedToken).not.toContain(TOKEN);
    expect(crypto.open(memory.rows[0]!.sealedToken, `channel-bot-token|user:1|${memory.rows[0]!.botId}`)).toBe(TOKEN);
    await expect(channel.connect("user:2", TOKEN)).rejects.toThrow(DiscordChannelError);
    rest.me.mockRejectedValueOnce(new DiscordApiError("DISCORD_UNAUTHORIZED"));
    await expect(channel.connect("user:1", TOKEN)).rejects.toThrow("Discord did not accept that token.");
    await channel.post({ botId: "900", channelId: "c", text: "x".repeat(4000) });
    expect(rest.send).toHaveBeenCalledTimes(3);
    await channel.post({ botId: "900", userId: "42", text: "hello" });
    expect(rest.openDirect).toHaveBeenCalledWith("42");
    expect(rest.send).toHaveBeenLastCalledWith("dm-42", "hello");
    expect(await channel.test("user:1")).toEqual({ ok: true, username: "orbit", error: null });
    channel.stop();
  });

  it("identifies with the minimal intents, beats, hands messages on, resumes after a reconnect and stops on a refused token", async () => {
    vi.useFakeTimers();
    const memory = memoryBots(), sockets = fakeSockets(), handle = vi.fn(async () => undefined);
    const rest = { me: vi.fn(async () => ({ id: "900", username: "orbit" })), send: vi.fn(), openDirect: vi.fn() };
    const channel = createDiscordChannel({ repo: memory.repo, crypto, handle, restFactory: () => rest as unknown as DiscordRestClient, socketFactory: sockets.factory });
    await channel.connect("user:1", TOKEN);
    channel.start();
    await vi.waitFor(() => expect(sockets.opened).toHaveLength(1));
    sockets.push(0, { op: 10, d: { heartbeat_interval: 1000 } });
    expect(sockets.opened[0]!.socket.sent[0]).toEqual({ op: 2, d: { token: TOKEN, intents: DISCORD_INTENTS, properties: expect.any(Object) } });
    sockets.push(0, { op: 0, t: "READY", s: 1, d: { session_id: "s1", resume_gateway_url: "wss://gateway-us-east1-b.discord.gg" } });
    sockets.push(0, { op: 0, t: "MESSAGE_CREATE", s: 2, d: dm });
    expect(handle).toHaveBeenCalledWith(expect.objectContaining({ provider: "DISCORD", eventId: "900:1", text: "hi" }));
    vi.advanceTimersByTime(1000);
    expect(sockets.opened[0]!.socket.sent.at(-1)).toEqual({ op: 1, d: 2 });
    // No ack before the next beat: a zombie connection is closed and resumed.
    vi.advanceTimersByTime(1000);
    expect(sockets.opened[0]!.socket.closed).toBe(4000);
    sockets.opened[0]!.socket.onclose?.({ code: 4000 });
    vi.advanceTimersByTime(5000);
    expect(sockets.opened[1]!.url).toBe("wss://gateway-us-east1-b.discord.gg/?v=10&encoding=json");
    sockets.push(1, { op: 10, d: { heartbeat_interval: 1000 } });
    expect(sockets.opened[1]!.socket.sent[0]).toEqual({ op: 6, d: { token: TOKEN, session_id: "s1", seq: 2 } });
    sockets.opened[1]!.socket.onclose?.({ code: 4004 });
    await vi.waitFor(() => expect(memory.rows[0]!.lastError).toBe("DISCORD_CLOSE_4004"));
    vi.advanceTimersByTime(60_000);
    expect(sockets.opened).toHaveLength(2);
    channel.stop();
  });
});
