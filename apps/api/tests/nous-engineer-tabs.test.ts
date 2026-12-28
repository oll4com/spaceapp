// Stable 23/12: Nous's pane lists leave the Engineer Copilot's CLI tabs out, so it took three at work for closed and opened others for their work.
import { describe, expect, it, vi } from "vitest";
import type { ClipboardItem, Pane, Room } from "@space/contracts";
import { InMemoryNousPlanMarksRepository } from "@space/db";
import { SpaceNotFoundError } from "@space/runtime";
import { renderNousWorldSections, type NousWorld } from "../src/nous/digest.js";
import { openEngineerTabs } from "../src/nous/engineer-tabs.js";
import { PANES_SHORT } from "../src/nous/lanes-light.js";
import { hiddenRoomPlans, nousPlanActivity } from "../src/nous/stalled-plans.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const owner = "user:operator";
const room = { id: "room:dino0001", name: "Dino", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const kate = { id: "pane:kate00001", roomId: room.id, paneName: "Kate", title: "Kate", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane;
const dana = { ...kate, id: "pane:dana00001", paneName: "Dana", title: "Dana", engineerCopilotMetadata: { version: 1, role: "WORKER", projectId: "engproj:links0001" } } as unknown as Pane;
const plan = { id: "clipboard:links0001", source: "PLAN", title: "Link library", text: "Link library", paneId: dana.id, roomId: room.id, executionStatus: "IN_PROGRESS", progressPercentage: 40, steps: [],
  createdAt: "2026-12-23T01:00:00.000Z", lastProgressAt: "2026-12-23T01:00:00.000Z" } as unknown as ClipboardItem;
const store = { listPanes: (_room: string, _closed?: boolean, withTabs?: boolean) => withTabs ? [kate, dana] : [kate] } as unknown as Parameters<typeof openEngineerTabs>[0];

describe("Nous sees the Engineer Copilot's CLI tabs as open", () => {
  it("names each tab in both forms of Rooms and panes, with its project, plan and the rule", async () => {
    const tabs = await openEngineerTabs(store, [room]);
    expect(tabs).toEqual([dana]);
    const sections = renderNousWorldSections({ rooms: [{ room, sample: { data: [kate], activity: {}, details: {}, sampledAt: "" } }], engineerTabs: tabs, notifications: [], decisions: [], notes: [], tasks: [], trains: "",
      now: "2026-12-23T09:30:00.000Z", plans: [plan] } as unknown as NousWorld);
    for (const name of ["Rooms and panes", PANES_SHORT]) {
      const text = sections.find((part) => part.name === name)!.text;
      expect(text).toContain('- Dana · pane:dana00001 · engproj:links0001 · plan "Link library" 40%');
      expect(text).toContain("never open or brief another for it");
    }
    expect(sections.find((part) => part.name === "Open plans")!.text).toContain("pane Dana");
  });

  it("takes a room deleted during the read as one without tabs, and still throws any other error", async () => {
    const failing = (error: Error) => ({ listPanes: async (id: string) => { if (id !== room.id) throw error; return [kate, dana]; } }) as unknown as typeof store;
    const rooms = [{ id: "room:gone0001" }, room];
    expect(await openEngineerTabs(failing(new SpaceNotFoundError("Room room:gone0001 was not found.")), rooms)).toEqual([dana]);
    await expect(openEngineerTabs(failing(new Error("database down")), rooms)).rejects.toThrow("database down");
  });

  it("never calls a plan stalled for want of a pane while a tab holds it", async () => {
    const elsewhere = await hiddenRoomPlans({ rooms: async () => [room], panes: async () => [kate, dana], planReports: async () => [] }, []);
    expect([...elsewhere]).toEqual([dana.id]);
    const activity = (seen?: Set<string>) => nousPlanActivity({ owner, plans: [plan], samples: [{ room, sample: { data: [kate], activity: {}, details: {}, sampledAt: "" } as never }],
      marks: new InMemoryNousPlanMarksRepository(), now: new Date("2026-12-23T09:30:00.000Z"), ...(seen ? { elsewhere: seen } : {}) });
    expect((await activity())[0]).toMatchObject({ stalled: true });
    expect((await activity(elsewhere))[0]).toMatchObject({ stalled: false, elsewhere: true });
  });

  it("reads a tab, refuses a send to it as open, and never calls it closed or gone", async () => {
    const tools = createNousTools({
      world: async () => "world", rooms: async () => [room], listPanes: async () => [kate], engineerTabs: async () => [dana],
      inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] } as never), paneReports: async (_owner: string, pane: Pane) => `${pane.paneName}'s reports: step 3 done`,
      roomTool: vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` })),
      plans: { list: async () => [plan], get: async () => plan, update: vi.fn() as never },
      tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
      clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
      memory: null, notifications: { list: async () => [], resolve: async () => true }, releaseTrain: vi.fn(async () => ""),
      setNote: vi.fn(async () => {}), ask: vi.fn() as never, withdraw: vi.fn(async () => false),
      allowances: async () => ({ promote: false, warm: false }), answerPrompt: vi.fn(async () => ({})), paneNotices: {} as never
    } as unknown as NousToolDeps);
    const run = (tool: string, args: Record<string, unknown>) => tools.execute(tool as never, args as never, { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" });
    expect((await run("space_room_status", { room: "Dino" })).result).toContain("Dana · pane:dana00001 · engproj:links0001");
    expect(await run("space_pane_reports", { room: "Dino", pane: dana.id })).toMatchObject({ ok: true, result: expect.stringContaining("Dana's reports: step 3 done") });
    expect(await run("space_send_to_pane", { room: "Dino", panes: [dana.id], text: "Continue step 4 of the link library" })).toMatchObject({ ok: false, result: expect.stringContaining("is open: a CLI tab of the Engineer Copilot on engproj:links0001") });
    expect((await run("space_plan_read", { plan: plan.id })).result).toContain("is open: a CLI tab");
  });

  it("names the lead for an unknown room, and the open tab that shares a closed pane's name", async () => {
    const lead = { ...kate, id: "pane:lead00001", paneName: "Andy", title: "Andy", mode: "ENGINEER_COPILOT" } as unknown as Pane;
    const proof = { ...room, id: "room:proof001", name: "Proof", kind: "AGENT_PROOF" } as unknown as Room;
    const closed = { ...kate, id: "pane:closed001", paneName: "Dana", title: "Dana", isClosed: true } as unknown as Pane;
    const run = (panes: Pane[], tool: string, args: Record<string, unknown>) => createNousTools({ copilots: {}, rooms: async () => [proof, room], engineerTabs: async () => [dana],
      listPanes: async (id: string) => id === room.id ? panes : [{ ...lead, id: "pane:test00001", roomId: proof.id }] } as unknown as NousToolDeps)
      .execute(tool as never, args as never, { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" });
    const brief = { room: "Engineer Copilot", pane: "Engineer Copilot", text: "Fix the link library" };
    const unknown = await run([kate, lead], "space_copilot_brief", brief);
    expect(unknown).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("its lead, which takes the briefs, is Andy (pane:lead00001) in Dino (room:dino0001)") });
    expect(unknown.result).toContain("space_copilot_answer");
    expect((await run([kate], "space_copilot_brief", brief)).result).not.toContain("its lead");
    expect(await run([kate, closed], "space_answer_pane", { room: "Dino", pane: "Dana", answer: "Option A" }))
      .toMatchObject({ ok: false, refused: true, holdCode: "PANE_CLOSED", result: expect.stringContaining("Another pane has that name: Dana (pane:dana00001) is open: a CLI tab of the Engineer Copilot on engproj:links0001") });
    expect((await run([kate, closed], "space_answer_pane", { room: "Dino", pane: closed.id, answer: "Option A" })).result).not.toContain("Another pane");
  });
});
