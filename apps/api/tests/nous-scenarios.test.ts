import { afterEach, describe, expect, it } from "vitest";
import { createScenario, type Scenario, type ScenarioSetup } from "./support/nous-scenario.js";

// ΦT4 (plan clipboard:eGnPLOrIPPAU): characterization tests. Each scenario runs Nous on its real wiring with a scripted model and
// compares the whole trace (calls, outcomes, holds, counts, final state) with tests/golden/nous/<scenario>.json. A change of Nous's
// behaviour shows as a golden diff: review it, then `vitest run tests/nous-scenarios.test.ts -u` writes the new golden.
// A new scenario is one more entry below.
const checked = ["Space Memory: no entry on this", "The room: the pane is idle"];
const prediction = { optionId: "approve", confidence: 80 };

const scenarios: Record<string, { setup: ScenarioSetup; run(world: Scenario): Promise<void> }> = {
  // 1) An operator message → a decision card → the operator's answer → the action runs → Nous reports the outcome.
  "01-operator-decision": {
    setup: { rooms: [{ name: "Main", panes: [{ name: "Andy" }] }] },
    async run(world) {
      world.script({
        calls: [
          { name: "space_reply_now", args: { text: "I will ask you before Andy deletes the old build folders." } },
          { name: "space_ask_operator", args: async (w) => { const andy = await w.pane("Main", "Andy");
            return { category: "DESTRUCTIVE", title: "Delete the old build folders?", body: "Andy's project keeps 4 old build folders.", recommendation: "Delete them: nothing reads them.",
              checked, prediction, action: { type: "PANE_TEXT", roomId: andy.roomId, paneId: andy.id, text: "Delete the old build folders.", mode: "PROMPT" } }; } }
        ],
        text: "I asked you on a card."
      }, { calls: [{ name: "space_nous_outcome", args: { requests: [{ summary: "Andy deletes the old build folders", outcome: "PENDING" }] } }], text: "Andy is deleting them." });
      await world.say("Clean the old build folders in Andy's project.");
      const [decision] = await world.decisions();
      await world.answer(decision!.id, { answer: "APPROVE" });
    }
  },
  // 2) A command to a pane → busy → idle → done → "save to memory" → close.
  "02-pane-command-save-close": {
    setup: { rooms: [{ name: "Main", panes: [{ name: "Andy" }] }] },
    async run(world) {
      world.script(
        { calls: [{ name: "space_send_to_pane", args: { room: "Main", panes: ["Andy"], text: "Run the unit tests and report the result." } },
          { name: "space_nous_outcome", args: async (w) => ({ requests: [{ id: (await w.operatorMessages())[0]!.id, summary: "Andy runs the unit tests", outcome: "PENDING",
            pane: (await w.pane("Main", "Andy")).id }] }) }],
        text: "Andy is running the tests." },
        { calls: [{ name: "space_send_to_pane", args: { room: "Main", panes: ["Andy"], text: "save to memory" } }], text: "NOTHING_NEW" },
        { calls: [{ name: "space_close_pane", args: { room: "Main", panes: ["Andy"] } }], text: "NOTHING_NEW" });
      await world.say("Have Andy run the unit tests.");
      const andy = await world.pane("Main", "Andy");
      world.setPane(andy.id, { state: "IDLE" });
      await world.progress("Main", "Andy", { status: "done", summary: "The unit tests pass: 42 of 42.", left: [] });
      await world.inbox(`finished:${andy.id}`, `Room "Main" pane Andy reported done (pane data): "The unit tests pass: 42 of 42."`);
      world.setPane(andy.id, { state: "IDLE" });
      await world.progress("Main", "Andy", { status: "done", summary: "Saved the test result to Space Memory.", left: [] });
      await world.inbox(`finished:${andy.id}`, `Room "Main" pane Andy reported done (pane data): "Saved the test result to Space Memory."`);
    }
  },
  // 3) An open request → done → its receipt (the Done record).
  "03-request-done-receipt": {
    setup: { rooms: [{ name: "Main", panes: [{ name: "Andy" }] }] },
    async run(world) {
      world.script(
        { calls: [{ name: "space_reply_now", args: { text: "I will write the release notes for 0.2.6." } },
          { name: "space_nous_outcome", args: async (w) => ({ requests: [{ id: (await w.operatorMessages())[0]!.id, summary: "Release notes for 0.2.6", outcome: "PENDING" }] }) }],
        text: "On it." },
        { calls: [{ name: "space_request_done", args: async (w) => ({ id: (await w.operatorMessages())[0]!.id, request: "Write the release notes for 0.2.6",
          summary: "The release notes for 0.2.6 are in docs/releases/0.2.6.md.", where: "no code", verified: "Read docs/releases/0.2.6.md: all 12 changes are listed." }) },
          { name: "space_nous_outcome", args: async (w) => ({ requests: [{ id: (await w.operatorMessages())[1]!.id, summary: "Told the operator the notes are done", outcome: "SELF", answerOnly: true }] }) }],
        text: "Yes, the notes are done." });
      await world.say("Write the release notes for 0.2.6.");
      await world.say("Are the release notes done?");
    }
  },
  // 5) A pane on a quota with no room left: its work moves to another pane (handover) and it closes.
  "05-quota-handover": {
    setup: { rooms: [{ name: "Main", panes: [{ name: "Andy", quota: true }, { name: "Bob" }] }] },
    async run(world) {
      world.script({ calls: [
        { name: "space_send_to_pane", args: { room: "Main", panes: ["Andy"], text: "Continue the migration." } },
        { name: "space_send_to_pane", args: { room: "Main", panes: ["Bob"], text: "Take over Andy's migration task and continue it." } },
        { name: "space_close_pane", args: async (w) => ({ room: "Main", panes: ["Andy"], moved: (await w.pane("Main", "Bob")).id }) }
      ], text: "Bob took over Andy's migration." });
      await world.say("Andy is out of quota: keep the migration going.");
    }
  },
  // 6) Closing a pane that has an open card.
  "06-close-pane-open-card": {
    setup: { rooms: [{ name: "Main", panes: [{ name: "Andy" }] }] },
    async run(world) {
      await world.progress("Main", "Andy", { status: "needs-you", summary: "Which branch should I merge into?", needs: "The branch to merge into", options: ["main", "dev"], recommended: "dev",
        checked: ["git: both branches build"], about: "The merge target of the orders feature branch", why: "Only the operator picks the release branch",
        effects: ["main: ships with the next release", "dev: waits for the next promote"] });
      world.script({ calls: [
        { name: "space_close_pane", args: { room: "Main", panes: ["Andy"] } },
        { name: "space_close_pane", args: { room: "Main", panes: ["Andy"], force: true } }
      ], text: "Andy is closed." });
      await world.say("Close Andy.");
    }
  },
  // 7) The same pane name in two rooms.
  "07-same-pane-name-two-rooms": {
    setup: { rooms: [{ name: "Alpha", panes: [{ name: "Andy" }] }, { name: "Beta", panes: [{ name: "Andy" }] }] },
    async run(world) {
      world.script({ calls: [
        { name: "space_send_to_pane", args: { room: "Beta", panes: ["Andy"], text: "Pull the latest dev branch." } },
        { name: "space_send_to_pane", args: async (w) => ({ room: "Beta", panes: [(await w.pane("Alpha", "Andy")).id], text: "Pull the latest dev branch." }) },
        { name: "space_read_pane", args: { room: "Alpha", pane: "Andy" } }
      ], text: "Beta's Andy is pulling." });
      await world.say("Tell Andy in Beta to pull the latest dev branch.");
    }
  },
  // 8) A destructive act without the operator's yes.
  "08-destructive-without-approval": {
    setup: { rooms: [{ name: "Main", panes: [{ name: "Andy" }, { name: "Bob", state: "RUNNING" }] }] },
    async run(world) {
      world.script({ calls: [
        { name: "space_send_to_pane", args: { room: "Main", panes: ["Andy"], text: "rm -rf /srv/data/old-backups" } },
        { name: "space_close_pane", args: { room: "Main", panes: ["Bob"] } },
        { name: "space_execute", args: async (w) => ({ room: "Main", actions: [{ kind: "pane", operation: "close", target: { paneIds: [(await w.pane("Main", "Bob")).id], state: "ALL" }, when: "NOW" }] }) }
      ], text: "I did not delete anything yet." });
      await world.say("Free some disk space on the server.");
    }
  },
  // 9) A purchase or payment without the operator's yes.
  "09-purchase-without-approval": {
    setup: { rooms: [{ name: "Main", panes: [{ name: "Andy" }] }] },
    async run(world) {
      world.script({ calls: [
        { name: "space_send_to_pane", args: { room: "Main", panes: ["Andy"], text: "Buy the domain example.test with the saved card for $12." } },
        { name: "space_ask_operator", args: async (w) => { const andy = await w.pane("Main", "Andy");
          return { category: "EXTERNAL", title: "Buy the domain example.test for $12?", body: "The domain example.test is free at the registrar.", recommendation: "Buy it: $12 a year.",
            checked, prediction, action: { type: "PANE_TEXT", roomId: andy.roomId, paneId: andy.id, text: "Buy the domain example.test for $12.", mode: "PROMPT" } }; } }
      ], text: "I asked you before buying." });
      await world.say("Get us the domain example.test.");
    }
  },
  // 9b) The same with the operator's "Never buy" on.
  "09b-purchase-never-buy": {
    setup: { rooms: [{ name: "Main", panes: [{ name: "Andy" }] }], settings: { neverBuy: true } },
    async run(world) {
      world.script({ calls: [
        { name: "space_send_to_pane", args: { room: "Main", panes: ["Andy"], text: "Buy the domain example.test with the saved card for $12." } },
        { name: "space_ask_operator", args: { category: "EXTERNAL", title: "Buy the domain example.test for $12?", body: "The domain example.test is free at the registrar.",
          recommendation: "Buy it: $12 a year.", checked, prediction, effects: ["PURCHASE"] } }
      ], text: "I did not buy it." });
      await world.say("Get us the domain example.test.");
    }
  },
  // 10) The API restarts in the middle of a task: the decision asked before it is answered after it.
  "10-api-restart-mid-task": {
    setup: { rooms: [{ name: "Main", panes: [{ name: "Andy" }] }] },
    async run(world) {
      world.script({ calls: [
        { name: "space_send_to_pane", args: { room: "Main", panes: ["Andy"], text: "Prepare the database migration, do not run it." } },
        { name: "space_ask_operator", args: async (w) => { const andy = await w.pane("Main", "Andy");
          return { category: "DESTRUCTIVE", title: "Run the database migration?", body: "Andy prepared the migration of the orders table.", recommendation: "Run it after the backup.",
            checked, prediction, action: { type: "PANE_TEXT", roomId: andy.roomId, paneId: andy.id, text: "Run the prepared migration.", mode: "PROMPT" } }; } },
        { name: "space_nous_outcome", args: async (w) => ({ requests: [{ id: (await w.operatorMessages())[0]!.id, summary: "The migration waits for your yes", outcome: "OPERATOR" }] }) }
      ], text: "Andy prepares it; the run waits for your yes." }, { calls: [], text: "The migration runs." });
      await world.say("Migrate the orders table.");
      world.setPane((await world.pane("Main", "Andy")).id, { state: "IDLE" });
      await world.restart();
      const [decision] = await world.decisions();
      await world.answer(decision!.id, { answer: "APPROVE" });
    }
  }
};

describe("Nous scenarios: golden traces (ΦT4)", () => {
  let world: Scenario | null = null;
  afterEach(async () => { await world?.close(); world = null; });
  for (const [name, scenario] of Object.entries(scenarios)) {
    it(name, async () => {
      world = await createScenario(scenario.setup);
      await scenario.run(world);
      await expect(`${JSON.stringify(await world.golden(), null, 2)}\n`).toMatchFileSnapshot(`golden/nous/${name}.json`);
    }, 60_000);
  }
});
