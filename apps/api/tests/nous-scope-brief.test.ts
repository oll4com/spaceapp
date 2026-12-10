import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, scopeLimitsLost, scopeWidened, type NousToolDeps } from "../src/nous/tools.js";
import { signUpIdentityHold } from "../src/nous/tool-guards.js";

/** 14/11 slice 22 (Daily Nous errors, ~16 corrections "acted beyond the order"): the operator's «μόνο …» limit lost in the brief to a pane. */

const owner = "user:operator";
const b2 = "οχι απενεργοποιεις τα backup του b2 μονο για το azure server!!";
const room = { id: "room:felix001", name: "Felix", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const andy = { id: "pane:andy0001", roomId: room.id, paneName: "Andy", title: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:codex", isClosed: false } as unknown as Pane;
const turn = (content: string, reason = "OPERATOR", person = true) => ({ owner, turnId: "nous_turn:s22", callId: "toolu_1", traceId: "trace:1",
  turn: { reason, operatorMessage: { id: "nous_msg:s22", content, person }, replyTo: [] } }) as never;

describe("scopeLimitsLost", () => {
  it("names the limit a brief leaves out, and keeps quiet when the brief holds it", () => {
    expect(scopeLimitsLost(b2, "Disable the B2 backup timers on every host.")).toEqual(["μονο για το azure server"]);
    expect(scopeLimitsLost(b2, "B2 backups off only on the Azure server (hypervisor); leave the other hosts as they are.")).toEqual([]);
    expect(scopeLimitsLost("θελω να μου φτιαξεις μια μονο οθονη για αρχη τιποτα αλλο!!", "Build the app: all screens.")).toHaveLength(1);
    expect(scopeLimitsLost("Κάνεις αλλαγές μόνο στα 100....", "Add photos and filters to the 100 products only.")).toEqual([]);
  });

  it("reads «απλά …» and «… τίποτα άλλο» as limits too (corrections 17/11 da464a6e, 18/11 6a9337d8)", () => {
    const disk = "σου ζητησα απλα να διαγραφει το περιεχομενο του δισκου του γερμανικου για το εξωτερικο δίσκο!!";
    expect(scopeLimitsLost(disk, "Unmount the Storage Box on hz-pve and hypervisor and disable its storages.")).toEqual(["απλα να διαγραφει το περιεχομενο του δισκου"]);
    expect(scopeLimitsLost(disk, "Delete only the content (διαγραφή περιεχομένου) of the German Storage Box disk; keep it mounted.")).toEqual([]);
    const civo = "δεν θελω να ζχηταει τιποτα--- απλα ενημερωνει το σχεδιο μας -- και κανει μια αναλυση κοστους -- τιποτα αλλο !!";
    expect(scopeLimitsLost(civo, "Draft the Civo mail asking explicitly for the Elevate tier.")).toEqual(["απλα ενημερωνει το σχεδιο μας", "και κανει μια αναλυση κοστους τιποτα αλλο"]);
    expect(scopeLimitsLost(civo, "Civo mail asks for nothing: it ενημερώνει for our 6-month σχέδιο and κάνει μια ανάλυση κόστους, nothing else.")).toEqual([]);
    expect(scopeLimitsLost("δεν ειναι απλα θεμα χρονου, κανε ολο το πλανο", "Run every step of the plan.")).toEqual([]);
  });

  it("finds no limit in «από μόνο σου», «όχι μόνο», «μόνο αν …» or a load percentage", () => {
    for (const said of ["γιατι δεν το ειχες κανει απο μονο σου ?", "οχι μονο τα types cli!!", "πατάει Confirm, μόνο αν δεν το πάτησες", "εισαι μονο 66% load", "εισαι μονο στο 39% πουσαρε",
      "απλά δεν δουλεύει το login, φτιάξ' το", "Thanks, nothing else"]) {
      expect(scopeLimitsLost(said, "Next step.")).toEqual([]);
    }
  });
});

describe("scopeWidened", () => {
  // Correction 28/11 2ea8dcda: the order e7eb5e7c named the API; the brief took the caps off the whole host.
  const io = "θελω να ενημερωσεις την μνημη α μην γινει ξανα η αλλαγη και ο περιορισμός στο api γιατι βγαζει εκτος το spaceapp!!";
  it("names an everywhere/every-host scope the operator never wrote", () => {
    expect(scopeWidened(io, "Remove the IO write caps everywhere: drop-ins, build slice, queue.")).toBe("everywhere");
    expect(scopeWidened(io, "Lift io.max on every service of vm_lab_j.")).toBe("every service");
    expect(scopeWidened(io, "Αφαίρεσε τα IO caps από παντού.")).toBe("παντου");
  });
  it("keeps quiet when the brief stays on target or the operator said all", () => {
    expect(scopeWidened(io, "Remove the IO caps only on the API path (space-api, Postgres); keep the CLI guard caps.")).toBeNull();
    expect(scopeWidened("κλεισε τα backup σε όλους τους servers", "Disable backups on every server.")).toBeNull();
    expect(scopeWidened("restart every pane host", "Restart the pane host on every host.")).toBeNull();
    expect(scopeWidened(io, "Make sure all tests pass.")).toBeNull();
  });
});

describe("space_send_to_pane: the operator's limit", () => {
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
  const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], roomTool,
    inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] }), quotaWaits: async () => [],
    allowances: async () => ({ promote: false, warm: false }) } as unknown as NousToolDeps);
  const send = (text: string, ctx: never) => tools.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text }, ctx);

  it("brings the limit on the result once per turn when the brief leaves it out; the same send then passes", async () => {
    const ctx = turn(b2);
    const held = await send("Disable the B2 backup timers on every host.", ctx) as { ok: boolean; refused?: boolean; result: string };
    expect(held).toMatchObject({ ok: true, result: expect.stringContaining("From your memory:") });
    expect(held.result).toContain("«μονο για το azure server»");
    expect(roomTool).toHaveBeenCalledTimes(1);
    expect(await send("Disable the B2 backup timers on every host.", ctx)).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory:") });
    expect(roomTool).toHaveBeenCalledTimes(2);
  });

  it("brings a brief that widens the order its note once, then the same send passes", async () => {
    const ctx = { ...turn("βγαλε τον περιορισμο στο api"), turnId: "nous_turn:wide" } as never;
    const held = await send("Remove the IO caps everywhere.", ctx) as { ok: boolean; refused?: boolean; result: string };
    expect(held).toMatchObject({ ok: true, result: expect.stringContaining("From your memory:") });
    expect(held.result).toContain("«everywhere»");
    expect(await send("Remove the IO caps everywhere.", ctx)).toMatchObject({ ok: true });
  });

  it("brings a sign-up brief that names no address its note once in any turn, then the same send passes (corrections fa4290a8, 42da77ca)", async () => {
    const ctx = { ...turn("θελω google partner για το oll4.com", "STANDING"), turnId: "nous_turn:signup" } as never;
    const held = await send("Create the Google Partners account for oll4.com and add the MCC.", ctx) as { ok: boolean; refused?: boolean; result: string };
    expect(held).toMatchObject({ ok: true, result: expect.stringContaining("From your memory:") });
    expect(held.result).toContain("personal Google");
    expect(await send("Create the Google Partners account for oll4.com and add the MCC.", ctx)).toMatchObject({ ok: true });
    expect(signUpIdentityHold("Sign up to Azure with lab@example.invalid (the company mailbox).")).toBeNull();
    expect(signUpIdentityHold("Δημιούργησε λογαριασμό Azure για την εταιρεία.")).not.toBeNull();
    for (const brief of ["Find why inbox εγγραφές stay stuck and fix it.", "Read the account's credits on Civo.", "Sign in to Upwork with the Vault login."]) expect(signUpIdentityHold(brief)).toBeNull();
    // 4-7/12 step log: briefs that forbid a sign-up, or open an account page, were held as sign-ups.
    for (const brief of ["Leave findbusiness.gr parked: no new signup, no landline substitute.", "Research and writing only. No code, no posting, no account creation or sign-up anywhere.",
      "5. Do NOT create any new Claude or Anthropic account or org.", "Create no new account and change no email.", "Μην δημιουργήσεις νέο λογαριασμό.",
      "In a browser pane, sign in and open account acct_1UgCwLEBSnmcsc.", "Open the Stripe 'Verify your account' page in a new tab."]) expect(signUpIdentityHold(brief)).toBeNull();
    // A negation in another clause, or "open a new account", still holds.
    for (const brief of ["No posting. Create the Huawei Cloud account for EXAMPLECO.", "No code, sign up to Apify.", "Open a new OVH account for EXAMPLECO."]) expect(signUpIdentityHold(brief)).not.toBeNull();
  });

  it("refuses a busy pane before the brief checks, so a held brief is never resent unchanged to it (queue.md 3/12 REVIEW, 4/12 Andy/Kate)", async () => {
    const busyTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
    const busy = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], roomTool: busyTool,
      inspectPane: async () => ({ text: "", state: "RUNNING", sessionId: "session:1", tasks: [] }), quotaWaits: async () => [],
      allowances: async () => ({ promote: false, warm: false }) } as unknown as NousToolDeps);
    const ctx = { ...turn("θελω google partner για το oll4.com", "STANDING"), turnId: "nous_turn:busy-signup" } as never;
    const held = await busy.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text: "Create the Google Partners account for oll4.com." }, ctx) as { ok: boolean; result: string };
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
    const signUp = "Create the Google Partners account for oll4.com.";
    const held = await tools.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text: `${signUp} Then run npm publish.` }, at("nous_turn:act")) as { result: string };
    expect(held).toMatchObject({ ok: false, refused: true, display: expect.stringMatching(/^Held back/) });
    expect(held.result).not.toContain("personal Google");
    expect(roomTool).not.toHaveBeenCalled();
    expect(await tools.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text: signUp }, at("nous_turn:cli"))).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*personal Google/) });
    expect(await tools.execute("space_send_to_pane", { room: "Felix", panes: ["Mia"], text: signUp }, at("nous_turn:brief"))).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*personal Google/) });
    expect(brief).toHaveBeenCalledTimes(1);
    expect(roomTool).toHaveBeenCalledTimes(1);
  });

  it("passes a brief that keeps it, a standing turn and a pane's own message", async () => {
    expect(await send("Κλείσε τα B2 backup μόνο για το Azure server (hypervisor).", turn(b2))).toMatchObject({ ok: true });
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
    const answer = (text: string) => f.tools.execute("space_answer_pane", { room: "Felix", pane: "Andy", answer: text }, ctx);
    expect(await answer("Draft the Civo mail asking for the Elevate tier.")).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*ενημερωνει το σχεδιο μας/) });
    expect(f.roomTool).toHaveBeenCalledTimes(1);
    expect(await answer("Civo: απλα ενημερωνει το σχεδιο μας και κανει μια αναλυση κοστους, τιποτα αλλο.")).toMatchObject({ ok: true });
    expect(f.roomTool).toHaveBeenCalledTimes(2);
  });

  it("checks every Space Control prompt in its batch and brings the limit on the batch's result", async () => {
    const f = fixture();
    const ctx = turn(b2);
    const action = (text: string) => ({ kind: "pane", operation: "prompt", target: { paneIds: [andy.id] }, text });
    const execute = (text: string) => f.tools.execute("space_execute", { room: "Felix", actions: [
      action("B2 backups off only on the Azure server."), action(text),
    ] }, ctx);
    expect(await execute("Disable B2 backups on every host.")).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*μονο για το azure server/) });
    expect(f.roomTool).toHaveBeenCalledTimes(1);
    expect(await execute("Disable B2 backups only on the Azure server.")).toMatchObject({ ok: true });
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
