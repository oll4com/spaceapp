// 14/12: a reused pane name closed the wrong pane; a plan read with an Engineer project's id said only "No plan".
import { describe, expect, it } from "vitest";
import type { Pane } from "@space/contracts";
import { youngByNameGuard } from "../src/nous/young-pane-by-name.js";
import { idKindNote } from "../src/nous/plan-ref.js";

const now = Date.parse("2026-12-14T08:18:30Z");
const pane = (id: string, name: string, createdAt: string) => ({ id, paneName: name, title: name, mode: "BROWSER", createdAt }) as unknown as Pane;

describe("youngByNameGuard", () => {
  const emma = pane("pane:2iiLwjUFSPtt", "Emma", "2026-12-14T08:15:03Z");
  const old = pane("pane:oldOldOld123", "Jack", "2026-12-14T06:00:00Z");
  const reused = new Map([["pane:2iiLwjUFSPtt", "pane:strayEmma123"], ["pane:oldOldOld123", "pane:earlierJack1"]]);
  it("refuses a pane opened 3 minutes ago whose name reached another pane before, and names its id", () => {
    const held = youngByNameGuard(["Emma"], [emma], reused, now);
    expect(held).toMatchObject({ ok: false, refused: true });
    expect(held!.result).toContain("pane:2iiLwjUFSPtt");
  });
  it("passes the same pane by id, an older pane by name, and a new pane whose name was never on another", () => {
    expect(youngByNameGuard(["pane:2iiLwjUFSPtt"], [emma], reused, now)).toBeNull();
    expect(youngByNameGuard(["2iiLwjUFSPtt"], [emma], reused, now)).toBeNull();
    expect(youngByNameGuard(["Jack"], [old], reused, now)).toBeNull();
    expect(youngByNameGuard(["Emma"], [emma], new Map(), now)).toBeNull();
  });
});

describe("idKindNote", () => {
  const projects = [{ id: "engproj:9Spu7v5ChOXV", title: "Nous app wave 1", status: "DONE", planId: null }];
  it("says a clipboard id that is an Engineer project's is that project", () => {
    expect(idKindNote("clipboard:9Spu7v5ChOXV", [], [], projects)).toContain("Engineer Copilot project engproj:9Spu7v5ChOXV");
    expect(idKindNote("engproj:9Spu7v5ChOXV", [], [], projects)).toContain("DONE");
    expect(idKindNote("clipboard:zzzzzzzzzzzz", [], [], projects)).toBe("");
  });
});
