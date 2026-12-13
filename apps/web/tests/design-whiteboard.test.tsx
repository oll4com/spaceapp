import { afterEach, describe, expect, it } from "vitest";
import { tabsForLayout } from "../src/features/design-pane/DesignPane.js";
import { DESIGN_DOCUMENT_MAX_BYTES, DesignDocumentSync, readWhiteboard, whiteboardKey, writeWhiteboard } from "../src/features/design-pane/whiteboard-store.js";
import { fakeSpace } from "./fixtures/design-document-space.js";


afterEach(() => window.localStorage.clear());

describe("the Design pane whiteboard (Excalidraw, plan clipboard:uY7PO19Wt0Ke)", () => {
  it("is a rail tab in both layouts, before the page builder and Setup", () => {
    for (const layout of ["split", "stacked"] as const) {
      const tabs = tabsForLayout(layout);
      expect(tabs.indexOf("whiteboard")).toBe(tabs.indexOf("setup") - 2);
    }
  });

  it("keeps each pane's board apart, and reads nothing from a missing or broken record", () => {
    const scene = { elements: [{ id: "rect-1", type: "rectangle" }], files: {} };
    expect(writeWhiteboard("pane:a", scene)).toBe(true);
    expect(readWhiteboard("pane:a")).toEqual(scene);
    expect(readWhiteboard("pane:b")).toBeNull();
    window.localStorage.setItem(whiteboardKey("pane:b"), "{not json");
    expect(readWhiteboard("pane:b")).toBeNull();
    window.localStorage.setItem(whiteboardKey("pane:b"), JSON.stringify({ elements: "x" }));
    expect(readWhiteboard("pane:b")).toBeNull();
  });
});

describe("the whiteboard kept in Space (plan clipboard:eomyn4R-tqpn stage 9)", () => {
  const board = (id: string) => ({ elements: [{ id, type: "rectangle" }], files: {} });

  it("reads Space first: Space's board opens even when this browser has an older copy", async () => {
    const { space, client } = fakeSpace({ data: board("space"), updatedAt: "2026-12-12T09:00:00.000Z" });
    const sync = new DesignDocumentSync("pane:a", "whiteboard", () => undefined, client, 0);
    expect(await sync.open(board("local"))).toEqual(board("space"));
    expect(sync.status).toBe("saved");
    expect(space.puts).toEqual([]);
    // An edit is saved over the version read; the same scene again is no second save.
    sync.schedule(board("edited"));
    await sync.flush();
    sync.schedule(board("edited"));
    await sync.flush();
    expect(space.puts).toEqual([{ data: board("edited"), base: "2026-12-12T09:00:00.000Z" }]);
  });

  it("sends this browser's board up on the first open with an empty Space, and never removes the browser's copy", async () => {
    writeWhiteboard("pane:a", board("local"));
    const { space, client } = fakeSpace();
    const sync = new DesignDocumentSync("pane:a", "whiteboard", () => undefined, client, 0);
    expect(await sync.open(readWhiteboard("pane:a") as never)).toEqual(board("local"));
    expect(space.stored?.data).toEqual(board("local"));
    expect(sync.status).toBe("saved");
    expect(readWhiteboard("pane:a")).toEqual(board("local"));
    // An empty Space and no local board: nothing to send.
    const empty = fakeSpace();
    expect(await new DesignDocumentSync("pane:b", "whiteboard", () => undefined, empty.client, 0).open(null)).toBeNull();
    expect(empty.space.puts).toEqual([]);
  });

  it("stops at another window's newer save until Reload or Keep mine", async () => {
    const { space, client } = fakeSpace({ data: board("first"), updatedAt: "2026-12-12T09:00:00.000Z" });
    const changes: string[] = [];
    const sync = new DesignDocumentSync("pane:a", "whiteboard", () => changes.push(sync.status), client, 0);
    await sync.open(null);
    space.stored = { data: board("other window"), updatedAt: "2026-12-12T09:05:00.000Z" };
    sync.schedule(board("mine"));
    await sync.flush();
    expect(sync.status).toBe("conflict");
    expect(sync.remote?.data).toEqual(board("other window"));
    // While in conflict nothing more is saved.
    sync.schedule(board("mine, more"));
    await sync.flush();
    expect(space.puts).toHaveLength(1);
    await sync.keepMine();
    expect(sync.status).toBe("saved");
    expect(space.stored?.data).toEqual(board("mine, more"));
    expect(space.puts.at(-1)?.base).toBe("2026-12-12T09:05:00.000Z");

    space.stored = { data: board("third window"), updatedAt: "2026-12-12T09:10:00.000Z" };
    sync.schedule(board("mine again"));
    await sync.flush();
    expect(sync.reload()).toEqual(board("third window"));
    expect(sync.status).toBe("saved");
    sync.schedule(board("after reload"));
    await sync.flush();
    expect(space.puts.at(-1)?.base).toBe("2026-12-12T09:10:00.000Z");
    expect(changes).toContain("conflict");
  });

  it("names the size bound instead of sending an oversized board, and keeps working when Space is out of reach", async () => {
    const { space, client } = fakeSpace();
    const sync = new DesignDocumentSync("pane:a", "whiteboard", () => undefined, client, 0);
    await sync.open(null);
    sync.schedule({ elements: [], files: { image: { dataURL: "x".repeat(DESIGN_DOCUMENT_MAX_BYTES) } } });
    await sync.flush();
    expect(sync.status).toBe("too-large");
    expect(space.puts).toEqual([]);

    const offline = fakeSpace();
    offline.space.fail = new Error("Space could not be reached.");
    const away = new DesignDocumentSync("pane:a", "whiteboard", () => undefined, offline.client, 0);
    expect(await away.open(board("local"))).toEqual(board("local"));
    expect(away.status).toBe("error");
    expect(away.error).toBe("Space could not be reached.");
  });
});
