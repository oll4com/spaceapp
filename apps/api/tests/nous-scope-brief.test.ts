import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, scopeLimitsLost, scopeWidened, type NousToolDeps } from "../src/nous/tools.js";
import { signUpIdentityHold } from "../src/nous/tool-guards.js";
import type { BriefScope } from "../src/nous/pane-text-effects.js";

/** 14/11 slice 22 (Daily Nous errors, ~16 corrections "acted beyond the order"): the operator's «μόνο …» limit lost in the brief to a pane. */

const owner = "user:operator";
const b2 = "οχι απενεργοποιεις τα backup του b2 μονο για το azure server!!";
const room = { id: "room:felix001", name: "Felix", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const andy = { id: "pane:andy0001", roomId: room.id, paneName: "Andy", title: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:codex", isClosed: false } as unknown as Pane;
const turn = (content: string, reason = "OPERATOR", person = true) => ({ owner, turnId: "nous_turn:s22", callId: "toolu_1", traceId: "trace:1",
  turn: { reason, operatorMessage: { id: "nous_msg:s22", content, person }, replyTo: [] } }) as never;

const azureOnly: BriefScope = { limits: ["μονο για το azure server"] };
const signsUp: BriefScope = { limits: [], createsAccount: true };

describe("scopeLimitsLost", () => {
  it("names the limit a brief leaves out, and keeps quiet when the brief holds it", () => {
    const limits = ["μονο για το azure server"];
    expect(scopeLimitsLost(limits, "Disable the B2 backup timers on every host.")).toEqual(limits);
    expect(scopeLimitsLost(limits, "B2 off «μόνο για το  Azure server» (hypervisor); leave the other hosts as they are.")).toEqual([]);
  });

  it("reads «απλά …» and «… τίποτα άλλο» as limits too (corrections 17/11 da464a6e, 18/11 6a9337d8)", () => {
    const civo = ["απλα ενημερωνει το σχεδιο μας", "τιποτα αλλο"];
    expect(scopeLimitsLost(civo, "Draft the Civo mail asking explicitly for the Elevate tier.")).toEqual(civo);
    expect(scopeLimitsLost(civo, "Civo mail: απλά ενημερώνει το σχέδιο μας, τίποτα άλλο.")).toEqual([]);
  });

  it("finds no limit in «από μόνο σου», «όχι μόνο», «μόνο αν …» or a load percentage", () => {
    // Nous declares no limit for these, so there is none to keep.
    expect(scopeLimitsLost([], "Next step.")).toEqual([]);
  });
});

describe("scopeWidened", () => {
  // Correction 28/11 2ea8dcda: the order e7eb5e7c named the API; the brief took the caps off the whole host.
  const io = "θελω να ενημερωσεις την μνημη α μην γινει ξανα η αλλαγη και ο περιορισμός στο api γιατι βγαζει εκτος το spaceapp!!";
  it("names an everywhere/every-host scope the operator never wrote", () => {
    expect(scopeWidened(io, "everywhere")).toBe("everywhere");
  });
  it("keeps quiet when the brief stays on target or the operator said all", () => {
    expect(scopeWidened(io, undefined)).toBeNull();
    expect(scopeWidened("κλεισε τα backup σε όλους τους servers", "σε ολους τους servers")).toBeNull();
  });
});

describe("space_send_to_pane: the operator's limit", () => {
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
  const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], roomTool,
    inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] }), quotaWaits: async () => [],
    allowances: async () => ({ promote: false, warm: false }) } as unknown as NousToolDeps);
  const send = (text: string, ctx: never, scope?: BriefScope) => tools.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text, ...(scope ? { scope } : {}) }, ctx);

  it("brings the limit on the result once per turn when the brief leaves it out; the same send then passes", async () => {
    const ctx = turn(b2);
    const held = await send("Disable the B2 backup timers on every host.", ctx, azureOnly) as { ok: boolean; refused?: boolean; result: string };
    expect(held).toMatchObject({ ok: true, result: expect.stringContaining("From your memory:") });
    expect(held.result).toContain("«μονο για το azure server»");
    expect(roomTool).toHaveBeenCalledTimes(1);
    expect(await send("Disable the B2 backup timers on every host.", ctx, azureOnly)).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory:") });
    expect(roomTool).toHaveBeenCalledTimes(2);
  });

  it("brings a brief that widens the order its note once, then the same send passes", async () => {
    const ctx = { ...turn("βγαλε τον περιορισμο στο api"), turnId: "nous_turn:wide" } as never;
    const held = await send("Remove the IO caps everywhere.", ctx, { limits: [], everywhere: "everywhere" }) as { ok: boolean; refused?: boolean; result: string };
    expect(held).toMatchObject({ ok: true, result: expect.stringContaining("From your memory:") });
    expect(held.result).toContain("«everywhere»");
    expect(await send("Remove the IO caps everywhere.", ctx, { limits: [], everywhere: "everywhere" })).toMatchObject({ ok: true });
  });

  it("brings a sign-up brief that names no address its note once in any turn, then the same send passes (corrections fa4290a8, 42da77ca)", async () => {
    const ctx = { ...turn("θελω google partner για το oll4.com", "STANDING"), turnId: "nous_turn:signup" } as never;
    const held = await send("Create the Google Partners account for oll4.com and add the MCC.", ctx, signsUp) as { ok: boolean; refused?: boolean; result: string };
    expect(held).toMatchObject({ ok: true, result: expect.stringContaining("From your memory:") });
    expect(held.result).toContain("personal Google");
    expect(await send("Create the Google Partners account for oll4.com and add the MCC.", ctx, signsUp)).toMatchObject({ ok: true });
    expect(signUpIdentityHold("Sign up to Azure with crew@example.test (the company mailbox).", signsUp)).toBeNull();
    // Only a brief that says it creates an account is checked: an account page, a parked or a forbidden sign-up is none.
    for (const scope of [undefined, { limits: [] }, { limits: [], createsAccount: false }]) expect(signUpIdentityHold("Do NOT create any new account.", scope)).toBeNull();
  });

  it("refuses a busy pane before the brief checks, so a held brief is never resent unchanged to it (queue.md 3/12 REVIEW, 4/12 Andy/Kate)", async () => {
    const busyTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
    const busy = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], roomTool: busyTool,
      inspectPane: async () => ({ text: "", state: "RUNNING", sessionId: "session:1", tasks: [] }), quotaWaits: async () => [],
      allowances: async () => ({ promote: false, warm: false }) } as unknown as NousToolDeps);
    const ctx = { ...turn("θελω google partner για το oll4.com", "STANDING"), turnId: "nous_turn:busy-signup" } as never;
    const held = await busy.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text: "Create the Google Partners account for oll4.com.", scope: signsUp }, ctx) as { ok: boolean; result: string };
    expect(held).toMatchObject({ ok: false, refused: true });
    expect(held.result).toContain("Busy-pane guard");
    expect(held.result).not.toContain("personal Google");
    expect(busyTool).not.toHaveBeenCalledWith("send_to_pane", expect.anything(), expect.anything());
  });

  it("holds the operator's act before the once-per-turn brief checks, whose note still rides on a CLI send and a copilot brief (3/12 Bruno/Kate, Andy)", async () => {
    const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
    const brief = vi.fn(async () => "briefed");
    const mail = { ...andy, id: "pane:mail0001", paneName: "Mia", title: "Mia", mode: "MARKETING_COPILOT", terminalRuntimeId: "cli:claude" } as unknown as Pane;
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy, mail], roomTool, copilots: { brief },
      inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] }), quotaWaits: async () => [],
      allowances: async () => ({ promote: false, warm: false }) } as unknown as NousToolDeps);
    const at = (turnId: string) => ({ ...turn("θελω google partner για το oll4.com", "STANDING"), turnId }) as never;
    const signUp = { room: "Felix", text: "Create the Google Partners account for oll4.com.", scope: signsUp };
    const held = await tools.execute("space_send_to_pane", { ...signUp, panes: ["Andy"], text: `${signUp.text} Then run npm publish.` }, at("nous_turn:act")) as { result: string };
    expect(held).toMatchObject({ ok: false, refused: true, display: expect.stringMatching(/^Held back/) });
    expect(held.result).not.toContain("personal Google");
    expect(roomTool).not.toHaveBeenCalled();
    expect(await tools.execute("space_send_to_pane", { ...signUp, panes: ["Andy"] }, at("nous_turn:cli"))).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*personal Google/) });
    expect(await tools.execute("space_send_to_pane", { ...signUp, panes: ["Mia"] }, at("nous_turn:brief"))).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*personal Google/) });
    expect(brief).toHaveBeenCalledTimes(1);
    expect(roomTool).toHaveBeenCalledTimes(1);
  });

  it("asks once for the scope of an order that gives none", async () => {
    const ctx = { ...turn(b2), turnId: "nous_turn:noscope" } as never;
    expect(await send("Disable the B2 backup timers.", ctx)).toMatchObject({ ok: true, result: expect.stringContaining("this call gives no scope") });
    expect(await send("Disable the B2 backup timers.", ctx)).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory:") });
  });

  it("passes a brief that keeps it, a standing turn and a pane's own message", async () => {
    expect(await send("Κλείσε τα B2 backup μόνο για το Azure server (hypervisor).", { ...turn(b2), turnId: "nous_turn:kept" } as never, azureOnly)).toMatchObject({ ok: true });
    expect(await send("Disable the B2 backup timers.", turn(b2, "STANDING"))).toMatchObject({ ok: true });
    expect(await send("Disable the B2 backup timers.", turn(b2, "OPERATOR", false))).toMatchObject({ ok: true });
  });
});

describe("the operator's limit on other dispatch paths", () => {
  const fixture = () => {
    const roomTool = vi.fn(async () => ({ ok: true, display: "sent", result: "sent" }));
    const answerPrompt = vi.fn(async () => ({}));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], roomTool, answerPrompt,
      inspectPane: async () => ({ text: "What should I change?", state: "WAITING_FOR_INPUT", sessionId: "session:1", promptFingerprint: "fp1", tasks: [] }),
      quotaWaits: async () => [], allowances: async () => ({ promote: false, warm: false }) } as unknown as NousToolDeps);
    return { tools, roomTool, answerPrompt };
  };

  it("keeps the Civo limit in an answer to a waiting pane (correction 6a9337d8)", async () => {
    const f = fixture();
    const ctx = turn("απλα ενημερωνει το σχεδιο μας -- και κανει μια αναλυση κοστους -- τιποτα αλλο !!");
    const scope = { limits: ["απλα ενημερωνει το σχεδιο μας", "κανει μια αναλυση κοστους", "τιποτα αλλο"] };
    const answer = (text: string) => f.tools.execute("space_answer_pane", { room: "Felix", pane: "Andy", answer: text, scope }, ctx);
    expect(await answer("Draft the Civo mail asking for the Elevate tier.")).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*ενημερωνει το σχεδιο μας/) });
    expect(f.roomTool).toHaveBeenCalledTimes(1);
    expect(await answer("Civo: απλα ενημερωνει το σχεδιο μας και κανει μια αναλυση κοστους, τιποτα αλλο.")).toMatchObject({ ok: true });
    expect(f.roomTool).toHaveBeenCalledTimes(2);
  });

  it("checks every Space Control prompt in its batch and brings the limit on the batch's result", async () => {
    const f = fixture();
    const ctx = turn(b2);
    const action = (text: string) => ({ kind: "pane", operation: "prompt", target: { paneIds: [andy.id] }, text });
    const execute = (text: string) => f.tools.execute("space_execute", { room: "Felix", scope: azureOnly, actions: [
      action("B2 backups off μονο για το azure server."), action(text),
    ] }, ctx);
    expect(await execute("Disable B2 backups on every host.")).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*μονο για το azure server/) });
    expect(f.roomTool).toHaveBeenCalledTimes(1);
    expect(await execute("Disable B2 backups μονο για το azure server.")).toMatchObject({ ok: true });
    expect(f.roomTool).toHaveBeenCalledTimes(2);
  });

  it("does not treat a decline or a menu choice as a new brief", async () => {
    for (const input of [{ decline: true }, { answer: "1" }]) {
      const f = fixture();
      expect(await f.tools.execute("space_answer_pane", { room: "Felix", pane: "Andy", ...input }, turn(b2))).toMatchObject({ ok: true });
      expect(f.roomTool).toHaveBeenCalledTimes(1);
    }
  });
});
