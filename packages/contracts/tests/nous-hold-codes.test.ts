import { describe, expect, it } from "vitest";
import { holdCodeOf, holdFactsOf, isNousHoldCode, withHoldCode } from "../src/nous-hold-codes.js";

describe("Nous hold codes (Φ1.1)", () => {
  it("reads the code and facts a guard put on an error, and nothing from its words", () => {
    const full = withHoldCode(new Error("Room room:x is capped at 4 active panes."), "ROOM_FULL", { paneCap: 4 });
    expect(holdCodeOf(full)).toBe("ROOM_FULL");
    expect(holdFactsOf(full)).toEqual({ paneCap: 4 });
    expect(holdCodeOf(new Error("Room room:x is capped at 4 active panes."))).toBeNull();
    expect(holdCodeOf({ holdCode: "SOMETHING_ELSE" })).toBeNull();
    expect(holdCodeOf(null)).toBeNull();
    expect(holdFactsOf({ paneCap: "4" })).toEqual({});
    expect(holdFactsOf(withHoldCode(new Error("x"), "SCHEDULE_ELSEWHERE", { roomId: "room:a" }))).toEqual({ roomId: "room:a" });
    expect(holdFactsOf({ roomId: 1, paneId: null })).toEqual({});
    expect(isNousHoldCode("PANE_NOT_READY")).toBe(true);
    expect(isNousHoldCode("pane_not_ready")).toBe(false);
  });
});
