import { dummyTurnInputSchema } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { expect, it } from "vitest";
import { cutNoted } from "../src/bridge-output.js";
import { executeMemoryActionBridge } from "../src/memory-action-bridge.js";

const search = async (bodies: string[], pageSize: number) => (await executeMemoryActionBridge({
  turnInput: dummyTurnInputSchema.parse({ roomId: "room:bridge-output", paneId: "pane:bridge-output", prompt: "find it", agentSessionId: "agent_session:bridge-output",
    selectedToolIds: ["memory:search"], traceId: "trace:bridge-output" }),
  store: new InMemorySpaceStore(),
  canonicalMemory: {
    list: async () => bodies.map((body, index) => ({ id: `memory:entry-${index}`, scope: "SYSTEM" as const, roomId: null, title: `Entry ${index}`, body,
      provenance: "/opt/spaceapp/docs/space_memory.md", createdAt: "2026-12-23T00:00:00.000Z" })),
    save: async () => { throw new Error("not saved here"); }
  },
  assistantContent: `\`\`\`space-memory-actions\n${JSON.stringify({ version: 1, actions: [{ toolId: "memory:search", action: { type: "search", q: "entry", scope: "SYSTEM", pageSize } }] })}\n\`\`\``
})).toolMessageContent!;

it("says that a text was cut and stays within the bound", () => {
  expect(cutNoted("short", 200)).toBe("short");
  const cut = cutNoted("x".repeat(500), 200);
  expect(cut).toHaveLength(200);
  expect(cut).toContain("[Cut: 500 characters");
});

it("reads a memory entry past 700 characters, whole with one match and marked with many", async () => {
  const body = `${"word ".repeat(1_000)}THE_END`;
  expect(await search([body], 1)).toContain("THE_END");
  const many = await search(Array.from({ length: 20 }, () => body), 20);
  expect(many).toContain(`bodyTruncated=true; bodyCharacters=${body.length}`);
  expect(many).toContain("id=memory:entry-19");
  expect(many.length).toBeLessThanOrEqual(12_000);
});
