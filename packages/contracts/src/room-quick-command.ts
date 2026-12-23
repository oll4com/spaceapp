import { CLI_PANE_TYPES } from "./pane-catalog.js";

export type RoomQuickCommand =
  | { type: "OPEN_PANES"; count: number; mode: "TERMINAL" | "CHAT" | "BROWSER" | "YOUTUBE"; runtimeId?: string }
  | { type: "SEARCH"; query: string; engine: "GOOGLE" | "YOUTUBE"; paneId?: string }
  | { type: "MUSIC"; action: "PLAY" | "PAUSE" | "NEXT" | "PREVIOUS"; target: "AUTO" | "YOUTUBE" };

/** The Room Agent's slash commands as its composer offers them; `/sort`, `/tree` and `/restart all` are read by space-control-quick.ts. */
export const ROOM_SLASH_COMMANDS = [
  { command: "/open", hint: "[1-16] codex, claude, chat, browser, youtube…" },
  { command: "/search", hint: "text, on Google" },
  { command: "/youtube", hint: "text, on YouTube" },
  { command: "/music", hint: "play, pause, next or previous [youtube]" },
  { command: "/sort", hint: "panes by start time" },
  { command: "/tree", hint: "panes in a Christmas tree" },
  { command: "/restart all", hint: "close every pane and open it again" }
] as const;

const paneModes = new Map([["chat", "CHAT"], ["browser", "BROWSER"], ["youtube", "YOUTUBE"]] as const);
const musicActions = new Map([["play", "PLAY"], ["pause", "PAUSE"], ["next", "NEXT"], ["previous", "PREVIOUS"]] as const);

/** A whole slash command; free text returns null and goes to the conversation, which calls typed tools. */
export function parseRoomQuickCommand(content: string): RoomQuickCommand | null {
  const text = content.trim();
  if (text.length > 1000) return null;
  const [name, ...args] = text.split(/\s+/);
  if (name === "/search" || name === "/youtube") {
    const query = text.slice(name.length).trim();
    return query ? { type: "SEARCH", query, engine: name === "/youtube" ? "YOUTUBE" : "GOOGLE" } : null;
  }
  if (name === "/music") {
    const action = musicActions.get(args[0] as "play");
    if (!action || args.length > 2 || (args[1] && args[1] !== "youtube")) return null;
    return { type: "MUSIC", action, target: args[1] ? "YOUTUBE" : "AUTO" };
  }
  if (name !== "/open" || args.length < 1 || args.length > 2) return null;
  const count = args.length === 2 ? Number(args[0]) : 1;
  if (!Number.isInteger(count) || count < 1 || count > 16) return null;
  const typeId = args.at(-1)!.toLowerCase();
  const mode = paneModes.get(typeId as "chat");
  if (mode) return { type: "OPEN_PANES", count, mode };
  const cli = CLI_PANE_TYPES.find((type) => type.typeId === typeId);
  return cli ? { type: "OPEN_PANES", count, mode: "TERMINAL", runtimeId: cli.id } : null;
}
