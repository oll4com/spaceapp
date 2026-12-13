import { describe, expect, it } from "vitest";
import { historicalToolHold } from "../src/nous/tool-holds.js";

// Daily Nous errors 13/12 (engproj:8ORAcThyNWX4): the 7 days' samples whose causes are fixed at the source stop counting; others still count.
describe("Daily Nous errors 13/12: fixed causes", () => {
  it("holds the recorded samples of fixed causes", () => {
    for (const [name, error] of [
      ["space_social_read", "X is not connected. Connect it in Nous Cloud › Connections."],
      ["space_social_read", "Bluesky is not connected. Connect it in Nous Cloud › Connections."],
      ["space_ask_operator", "Invalid regular expression: /(?<![\\p{L}\\p{N}])census\\-labs/u: Invalid escape"],
      ["space_db_query", "Postgres: operator is not unique: ~ unknown (code 42725)"],
      ["space_copilot_answer", "No Mail Copilot pane is open."],
      ["space_execute", "FAILED panes.move: Invalid request data. targetRoomId: Too small: expected string to have >=8 characters"],
      ["space_plan_update", "The plan has no step \"<parameter name=\\\"step\\\">2\"; its steps are none. Add new steps with addSteps."]
    ] as const) expect(historicalToolHold(name, error), name).toBe(true);
  });

  it("keeps real failures counted", () => {
    for (const [name, error] of [
      ["space_social_read", "X answered 500."],
      ["space_ask_operator", "Invalid regular expression: /(a/: Unterminated group"],
      ["space_db_query", "Postgres: invalid input syntax for type timestamp with time zone: \"2026-11-16 04\" (code 22007)"],
      ["space_copilot_answer", "No Mail Copilot pane is open and the asking pane is gone: open a Mail pane, then answer again."],
      ["space_execute", "FAILED panes.move: Pane is outside this room."],
      ["space_plan_update", "The plan has no step \"4\"; its steps are 1-3. Add new steps with addSteps."]
    ] as const) expect(historicalToolHold(name, error), name).toBe(false);
  });
});
