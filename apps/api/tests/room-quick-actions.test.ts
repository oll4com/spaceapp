import { expect, it, vi } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { createRoomQuickActions } from "../src/room-quick-actions.js";

it("opens a browser for a search and reuses it for the next encoded query", async () => {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Quick commands", initialPaneCount: 0 });
  const navigate = vi.fn(async (..._args: unknown[]) => {});
  const execute = createRoomQuickActions({ store, assertRuntimeEnabled: async () => {}, navigate, publish: async () => {} });
  await execute(room.id, { type: "SEARCH", query: "Cats & Dogs", engine: "GOOGLE" }, "trace:search");
  await execute(room.id, { type: "SEARCH", query: "jazz", engine: "YOUTUBE" }, "trace:search");
  expect(store.listPanes(room.id).filter(p => !p.isClosed)).toHaveLength(1);
  expect(navigate.mock.calls.map(call => call[1])).toEqual(["https://www.google.com/search?q=Cats+%26+Dogs", "https://www.youtube.com/results?search_query=jazz"]);
});
