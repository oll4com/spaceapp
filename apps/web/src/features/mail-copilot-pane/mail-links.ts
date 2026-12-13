import { api } from "../../api.js";
import { requestNousFocus } from "../nous-focus/nous-focus-events.js";

// Operator 13/12: a link in a mail opens in Space's browser. The mail frame stays sandboxed with an opaque origin (no session cookie on its
// requests); the one script it may run sends a clicked link's address out, nothing else.
export const MAIL_LINK_SCRIPT = `document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(!a)return;e.preventDefault();parent.postMessage({type:"space-mail-link",url:a.href},"*")},true);`;
/** The script's CSP hash: apps/web/server.mjs allows exactly it (guard: tests/mail-links.test.ts). */
export const MAIL_LINK_SCRIPT_HASH = "sha256-MavElX9YtbsST1lkP5mUs3f7MG2iT6BobKDQcYPr4+U=";
/** Starts a mail frame's srcdoc: only the link script runs (the mail's own scripts and on* handlers stay blocked). Its iframe: sandbox="allow-scripts" data-mail-frame. */
export const MAIL_FRAME_HEAD = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src '${MAIL_LINK_SCRIPT_HASH}'"><script>${MAIL_LINK_SCRIPT}</script>`;

/** Opens the address in the room's browser pane (a new one when it has none), shown in the Teleport window over this screen. */
export async function openInSpaceBrowser(url: string, roomId: string): Promise<void> {
  const open = (await api.panes(roomId)).data.find((pane) => pane.mode === "BROWSER" && !pane.isClosed);
  const pane = open ?? await api.createPane(roomId, "Browser", "BROWSER");
  requestNousFocus({ roomId, paneId: pane.id, immediate: true, float: true, url });
}

/** A message counts only from a mail frame on this page, with an http(s) address. */
export function mailLinkFrom(event: MessageEvent): { url: string; frame: HTMLIFrameElement } | null {
  const data = event.data as { type?: unknown; url?: unknown } | null;
  if (data?.type !== "space-mail-link" || typeof data.url !== "string" || !/^https?:\/\//i.test(data.url)) return null;
  const frame = [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-mail-frame]")].find((entry) => entry.contentWindow === event.source);
  return frame ? { url: data.url, frame } : null;
}

if (typeof window !== "undefined") window.addEventListener("message", (event) => {
  const link = mailLinkFrom(event);
  if (!link) return;
  // The pane's room, else the room on screen (a mail read in a dialog).
  const roomId = link.frame.closest<HTMLElement>("[data-space-room-id]")?.dataset.spaceRoomId ?? document.querySelector<HTMLElement>("[data-interface-theme][data-room-id]")?.dataset.roomId;
  if (!roomId) { window.open(link.url, "_blank", "noopener,noreferrer"); return; }
  void openInSpaceBrowser(link.url, roomId).catch(() => window.open(link.url, "_blank", "noopener,noreferrer"));
});
