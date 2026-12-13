import { createHash } from "node:crypto";
import serverSource from "../server.mjs?raw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";
import { MAIL_FRAME_HEAD, MAIL_LINK_SCRIPT, MAIL_LINK_SCRIPT_HASH, mailLinkFrom, openInSpaceBrowser } from "../src/features/mail-copilot-pane/mail-links.js";
import { NOUS_FOCUS_EVENT } from "../src/features/nous-focus/nous-focus-events.js";

// Operator 13/12: a link in a mail opens in Space's browser; the frame runs only this script.
describe("mail links", () => {
  afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; });

  it("the CSP hash is the script's, the app's CSP allows it, and the frame's own CSP allows nothing else", () => {
    expect(MAIL_LINK_SCRIPT_HASH).toBe(`sha256-${createHash("sha256").update(MAIL_LINK_SCRIPT).digest("base64")}`);
    expect(serverSource).toContain(`'${MAIL_LINK_SCRIPT_HASH}'`);
    expect(MAIL_FRAME_HEAD).toContain(`content="script-src '${MAIL_LINK_SCRIPT_HASH}'"`);
  });

  it("takes a link only from a mail frame on the page, and only an http(s) one", () => {
    const frame = document.createElement("iframe");
    frame.setAttribute("data-mail-frame", "");
    document.body.append(frame);
    const from = (data: unknown, source: unknown = frame.contentWindow) => mailLinkFrom(new MessageEvent("message", { data, source: source as Window }));
    expect(from({ type: "space-mail-link", url: "https://examplestore.example/el/" })?.url).toBe("https://examplestore.example/el/");
    expect(from({ type: "space-mail-link", url: "javascript:alert(1)" })).toBeNull();
    expect(from({ type: "space-mail-link", url: "https://x.example/" }, window)).toBeNull();
  });

  it("opens the room's browser pane in the Teleport window at the address, and makes one when the room has none", async () => {
    const seen: unknown[] = [];
    const onFocus = (event: Event) => seen.push((event as CustomEvent).detail);
    window.addEventListener(NOUS_FOCUS_EVENT, onFocus);
    installSpaceRuntime(liveRuntime);
    vi.spyOn(liveRuntime.api, "panes").mockResolvedValueOnce({ data: [{ id: "pane:browser00001", mode: "BROWSER", isClosed: false }] } as never)
      .mockResolvedValueOnce({ data: [] } as never);
    const create = vi.spyOn(liveRuntime.api, "createPane").mockResolvedValue({ id: "pane:browser00002" } as never);
    await openInSpaceBrowser("https://examplestore.example/el/", "room:work000001");
    await openInSpaceBrowser("https://examplestore.example/el/", "room:work000001");
    window.removeEventListener(NOUS_FOCUS_EVENT, onFocus);
    expect(create).toHaveBeenCalledWith("room:work000001", "Browser", "BROWSER");
    expect(seen).toEqual([
      { roomId: "room:work000001", paneId: "pane:browser00001", immediate: true, float: true, url: "https://examplestore.example/el/" },
      { roomId: "room:work000001", paneId: "pane:browser00002", immediate: true, float: true, url: "https://examplestore.example/el/" }]);
  });
});
