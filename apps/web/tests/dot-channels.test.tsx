import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelsStatus } from "@space/contracts";
import { DotChannels } from "../src/features/agent-pane/DotChannels.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

beforeEach(() => installSpaceRuntime(liveRuntime));
afterEach(cleanup);
const status = (overrides: Partial<ChannelsStatus> = {}): ChannelsStatus => ({
  providers: [{ provider: "SLACK", configured: true, reason: null }, { provider: "TEAMS", configured: false, reason: "Teams needs a bot registration on this server." }],
  identities: [], threads: [], ...overrides });

describe("Slack and Teams section", () => {
  it("creates a one-time link code for the configured providers and explains what is missing", async () => {
    const createCode = vi.fn(async () => ({ code: "ABCD-2345", expiresAt: "2026-10-11T08:10:00.000Z" }));
    render(<DotChannels read={async () => status()} createCode={createCode} unlink={vi.fn()} />);
    expect(await screen.findByText("No Slack or Teams account linked.")).toBeTruthy();
    expect(screen.getByText("Teams: not set up on this server yet.")).toBeTruthy();
    expect(screen.getByText("How to set it up").closest("details")?.textContent).toContain("Teams needs a bot registration on this server.");
    fireEvent.click(screen.getByRole("button", { name: "Create link code" }));
    expect(await screen.findByText("link ABCD-2345")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/to the Space app in a direct message in Slack before .* The code works once\./);
  });

  it("lists linked accounts and unlinks only after confirmation", async () => {
    const unlink = vi.fn(async (identityId: string) => ({ identityId, unlinked: true }));
    const identityId = `channel_identity:${"1".repeat(32)}`;
    render(<DotChannels read={async () => status({ identities: [{ identityId, provider: "SLACK", tenantId: "T1", displayName: "Maria", linkedAt: "2026-10-11T08:00:00.000Z" }],
      threads: [{ threadId: `channel_thread:${"2".repeat(32)}`, provider: "SLACK", conversationKind: "DIRECT", dotId: `dot:${"3".repeat(32)}`, replyInThread: true, updatedAt: "2026-10-11T08:00:00.000Z" }] })}
      createCode={vi.fn()} unlink={unlink} />);
    expect(await screen.findByText("Slack · Maria")).toBeTruthy();
    expect(screen.getByText(/1 threads/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
    expect(unlink).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Unlink" })[0]!);
    await waitFor(() => expect(unlink).toHaveBeenCalledWith(identityId));
    expect(await screen.findByText("Unlinked. Space no longer accepts messages from that account.")).toBeTruthy();
  });

  it("shows when Slack and Teams are unavailable", async () => {
    render(<DotChannels read={async () => { throw new Error("down"); }} createCode={vi.fn()} unlink={vi.fn()} />);
    expect(await screen.findByText("Slack and Teams unavailable.")).toBeTruthy();
  });

  it("connects a Discord bot with its own guide and shows its problem code", async () => {
    const providers = [{ provider: "DISCORD" as const, configured: true, reason: null }];
    let bot: ChannelsStatus["bots"] = [];
    const discord = {
      connectDiscordBot: vi.fn(async () => { bot = [{ provider: "DISCORD" as const, username: "orbit", senderMode: "OWNER" as const, connectedAt: "2026-12-10T09:00:00.000Z", lastError: "DISCORD_CLOSE_4004" }]; return bot[0]!; }),
      testDiscordBot: vi.fn(), setDiscordSenderMode: vi.fn(), disconnectDiscordBot: vi.fn()
    };
    render(<DotChannels read={async () => status({ providers, bots: bot })} createCode={vi.fn()} unlink={vi.fn()} discord={discord} />);
    expect(await screen.findByText(/Discord Developer Portal/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Bot token"), { target: { value: "MTIz.discord-secret-token-value" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText("Discord reported a problem: DISCORD_CLOSE_4004")).toBeTruthy();
    expect(discord.connectDiscordBot).toHaveBeenCalledWith("MTIz.discord-secret-token-value");
    expect(document.body.textContent).not.toContain("discord-secret-token-value");
  });

  it("connects a Telegram bot with a guide, never shows the token again, tests it, sets who may use it and disconnects after confirmation", async () => {
    const providers = [{ provider: "TELEGRAM" as const, configured: true, reason: null }];
    let bot: ChannelsStatus["bots"] = [];
    const telegram = {
      connectTelegramBot: vi.fn(async () => { bot = [{ provider: "TELEGRAM" as const, username: "orbit_dots_bot", senderMode: "OWNER" as const, connectedAt: "2026-12-08T09:00:00.000Z", lastError: null }]; return bot[0]!; }),
      testTelegramBot: vi.fn(async () => ({ ok: true, username: "orbit_dots_bot", error: null })),
      setTelegramSenderMode: vi.fn(async () => bot![0]!),
      disconnectTelegramBot: vi.fn(async () => { bot = []; return { disconnected: true }; })
    };
    render(<DotChannels read={async () => status({ providers, bots: bot })} createCode={vi.fn()} unlink={vi.fn()} telegram={telegram} />);
    expect(await screen.findByText(/open @BotFather and send \/newbot/)).toBeTruthy();
    const field = screen.getByLabelText("Bot token") as HTMLInputElement;
    expect(field.type).toBe("password");
    fireEvent.change(field, { target: { value: "123456789:AAH-secret-token-value" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText("@orbit_dots_bot")).toBeTruthy();
    expect(telegram.connectTelegramBot).toHaveBeenCalledWith("123456789:AAH-secret-token-value");
    expect(document.body.textContent).not.toContain("AAH-secret-token-value");
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByText("Telegram answered: the bot works.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Who can use your Dots here"), { target: { value: "LINKED" } });
    await waitFor(() => expect(telegram.setTelegramSenderMode).toHaveBeenCalledWith("LINKED"));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(telegram.disconnectTelegramBot).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Disconnect" })[0]!);
    await waitFor(() => expect(telegram.disconnectTelegramBot).toHaveBeenCalled());
    expect(await screen.findByText("Telegram bot disconnected.")).toBeTruthy();
  });
});
