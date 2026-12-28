import { describe, expect, it, vi } from "vitest";
import { withHoldCode, type Pane, type Room } from "@space/contracts";
import { expectStoredHolds } from "./support/held-facts.js";
import { createNousTools, nousToolLabel, type NousToolDeps } from "../src/nous/tools.js";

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
    const web = { read: async () => { throw Object.assign(new Error("no such name"), { code: "ENOTFOUND", hostname: "demo.spaceapp.dev" }); } };
    expect(await tools({ web } as never).execute("space_web_read", { url: "https://demo.spaceapp.dev/api/desktop/latest" }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("The domain demo.spaceapp.dev does not exist") });
    const down = { read: async () => { throw new Error("connect ECONNREFUSED 1.2.3.4:443"); } };
    expect((await tools({ web: down } as never).execute("space_web_read", { url: "https://example.test" }, ctx)).refused).toBeFalsy();
  });

  it("holds a web read, a slow search and a spent search by their codes, never by their words (Φ3 (29))", async () => {
    const run = (tool: "space_web_read" | "space_web_search", error: Error) => tools({ web: { read: async () => { throw error; }, search: async () => { throw error; } } } as never)
      .execute(tool, tool === "space_web_read" ? { url: "https://example.test" } : { query: "seed funds" }, ctx);
    expect(await run("space_web_read", withHoldCode(new Error("A picture."), "BINARY_FILE"))).toMatchObject({ refused: true, result: "A picture. Read another page, or a text version of it." });
    expect(await run("space_web_read", withHoldCode(new Error("Silent."), "SITE_DOWN"))).toMatchObject({ refused: true, result: "Silent." });
    expect(await run("space_web_search", withHoldCode(new Error("Spent."), "QUOTA_NO_ROOM"))).toMatchObject({ refused: true, display: "Web search is out of quota", result: "Spent." });
    expect(await run("space_web_search", withHoldCode(new Error("Slow."), "SEARCH_SLOW"))).toMatchObject({ refused: true, display: "The search was too slow", result: "Slow." });
    expect((await run("space_web_read", new Error("x is image/png, not a text page."))).refused).toBeFalsy();
  });

  it("names a tool's done act from the same label as its running one", () => {
    expect(nousToolLabel("space_web_read", { url: "https://a.test" })).toBe("Reading https://a.test");
    expect(nousToolLabel("space_web_read", { url: "https://a.test" }, true)).toBe("Read https://a.test");
    expect(nousToolLabel("space_files_list", { find: "Listing" }, true)).toBe('Searched the agent workspace for "Listing"');
    expect(nousToolLabel("space_queue_status", {}, true)).toBe("Read the merge queues");
  });

  it("finds a room named with the note the world's heading adds after it", async () => {
    const mail = { ...room, id: "room:mailops1", name: "Mail Operations", copilotsOnly: true } as unknown as Room;
    const roomTool = vi.fn(async () => ({ ok: true, display: "ran", result: "ran" }));
    const result = await tools({ rooms: async () => [room, mail], roomTool } as never).execute("space_read_pane", { room: "Mail Operations (copilots only)", pane: "Andy" }, ctx);
    expect(result.result).not.toMatch(/No room named/);
  });

  it("reads the counted samples as the holds they are now", () => {
    expectStoredHolds("space_web_read", ["getaddrinfo ENOTFOUND demo.spaceapp.dev"]);
    expectStoredHolds("space_web_read", [], ["Cannot read properties of undefined (reading 'text')"]);
  });
});
