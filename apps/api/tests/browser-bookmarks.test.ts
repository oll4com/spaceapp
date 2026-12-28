import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PaneBrowserSession } from "@space/contracts";
import { expect, it } from "vitest";
import { importManagedBrowserBookmarks, parseChromeBookmarksImport } from "../src/browser-bookmarks.js";

it("imports and lists every bookmark of a file (500 imported and 1,000 listed at most before)", async () => {
  const profilePath = await mkdtemp(join(tmpdir(), "space-bookmarks-"));
  try {
    const children = Array.from({ length: 1_200 }, (_, index) => ({ type: "url", id: String(index + 10), name: `Page ${index}`, url: `https://example.com/${index}` }));
    const file = Buffer.from(JSON.stringify({ roots: { bookmark_bar: { type: "folder", id: "1", name: "Bar", children } }, version: 1 }));
    const session = { sessionId: "browser_session:one", paneId: "pane:one", roomId: "room:one", profilePath } as PaneBrowserSession;
    const imported = await importManagedBrowserBookmarks(session, parseChromeBookmarksImport(file));
    expect(imported).toMatchObject({ importedCount: 1_200, skippedCount: 0 });
    expect(imported.bookmarks).toHaveLength(1_200);
  } finally {
    await rm(profilePath, { recursive: true, force: true });
  }
});
