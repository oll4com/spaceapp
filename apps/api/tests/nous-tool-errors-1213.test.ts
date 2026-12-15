import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { historicalToolHold } from "../src/nous/tool-holds.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

/** Daily Nous errors 13/12: a call whose answer is the target's state is held, not counted as a failed tool. */

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1213", callId: "toolu_1213", traceId: "trace:1213" };
const room = { id: "room:felix001", name: "Felix", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const tools = (overrides: Partial<NousToolDeps> = {}) => createNousTools({
  world: async () => "world", rooms: async () => [room], listPanes: async () => [] as Pane[],
  roomTool: vi.fn(async () => ({ ok: true, display: "ran", result: "ran" })),
  inspectPane: async () => ({ text: "", state: "UNKNOWN", sessionId: "session:1", tasks: [] }),
  allowances: async () => ({ promote: false, warm: false }), notifications: { list: async () => [], resolve: async () => true }, paneNotices: {},
  ...overrides
} as unknown as NousToolDeps);

describe("Daily Nous errors 13/12", () => {
  it("answers a read of a host that is not in DNS as a clean domain-does-not-exist hold", async () => {
    const web = { read: async () => { throw new Error("getaddrinfo ENOTFOUND demo.spaceapp.dev"); } };
    expect(await tools({ web } as never).execute("space_web_read", { url: "https://demo.spaceapp.dev/api/desktop/latest" }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("The domain demo.spaceapp.dev does not exist") });
    const down = { read: async () => { throw new Error("connect ECONNREFUSED 1.2.3.4:443"); } };
    expect((await tools({ web: down } as never).execute("space_web_read", { url: "https://example.test" }, ctx)).refused).toBeFalsy();
  });

  it("finds a room named with the note the world's heading adds after it", async () => {
    const mail = { ...room, id: "room:mailops1", name: "Mail Operations", copilotsOnly: true } as unknown as Room;
    const roomTool = vi.fn(async () => ({ ok: true, display: "ran", result: "ran" }));
    const result = await tools({ rooms: async () => [room, mail], roomTool } as never).execute("space_read_pane", { room: "Mail Operations (copilots only)", pane: "Andy" }, ctx);
    expect(result.result).not.toMatch(/No room named/);
  });

  it("reads the counted samples as the holds they are now", () => {
    expect(historicalToolHold("space_web_read", "getaddrinfo ENOTFOUND demo.spaceapp.dev")).toBe(true);
    expect(historicalToolHold("space_web_read", "Cannot read properties of undefined (reading 'text')")).toBe(false);
  });
});
