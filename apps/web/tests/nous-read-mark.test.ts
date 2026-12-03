import { describe, expect, it } from "vitest";
import { nextReadMark, readRows } from "../src/features/nous/nous-read-mark.js";

// Five 100px rows from 0 to 500; the view shows 200px of them.
const ats = ["t1", "t2", "t3", "t4", "t5"];
const box = (index: number) => ({ top: index * 100, bottom: index * 100 + 100 });

describe("Nous last-read mark", () => {
  it("starts at the last row the view shows whole", () => {
    expect(nextReadMark(ats, box, null, { top: 0, bottom: 250 }, new Set())).toBe("t2");
  });
  it("follows the operator reading down from it", () => {
    expect(nextReadMark(ats, box, "t2", { top: 150, bottom: 400 }, new Set())).toBe("t4");
  });
  it("stays where they left off when the view jumped past it (open at the newest)", () => {
    expect(nextReadMark(ats, box, "t1", { top: 300, bottom: 500 }, new Set())).toBe("t1");
  });
  it("keeps following when the first unread row shifted above the view after it was seen (operator 27/11)", () => {
    const seen = new Set<string>();
    expect(nextReadMark(ats, box, "t1", { top: 100, bottom: 300 }, seen)).toBe("t3");
    // The rows above took their real height: t2 and t3 moved up out of view before the mark was saved, then the operator reads on.
    expect(nextReadMark(ats, box, "t1", { top: 300, bottom: 500 }, seen)).toBe("t5");
  });
  it("reads the rows a fast scroll passed between two frames, but not those a jump or opening at the newest passed (operator 30/11, phone)", () => {
    const rows = Array.from({ length: 12 }, (_, n) => `t${String(n + 1).padStart(2, "0")}`);
    const swept = { at: null as string | null }, seen = new Set<string>();
    expect(nextReadMark(rows, box, "t01", { top: 0, bottom: 250 }, seen, swept)).toBe("t02");
    // The next sampled frame is 800px further down: t03 to t08 ended inside no frame.
    expect(nextReadMark(rows, box, "t02", { top: 800, bottom: 1050 }, seen, swept)).toBe("t10");
    // A jump (swept.at back to null) past unread rows leaves them unread.
    expect(nextReadMark(rows, box, "t02", { top: 800, bottom: 1050 }, new Set(), { at: null })).toBe("t02");
  });
  it("reads nothing while a row in view is still an unpainted placeholder, then reads it once painted (dev 30/11)", () => {
    const swept = { at: "t1" as string | null }, seen = new Set<string>();
    const placeholder = (index: number) => ({ ...box(index), skipped: index === 2 });
    expect(nextReadMark(ats, placeholder, "t1", { top: 100, bottom: 300 }, seen, swept)).toBe("t1");
    expect([seen.size, swept.at]).toEqual([0, "t1"]);
    expect(nextReadMark(ats, box, "t1", { top: 100, bottom: 300 }, seen, swept)).toBe("t3");
  });
  it("never moves back while they read older messages", () => {
    expect(nextReadMark(ats, box, "t4", { top: 0, bottom: 200 }, new Set())).toBe("t4");
  });
  it("counts the rows the band covers, none for a mark older than the loaded rows", () => {
    expect(readRows(ats, "t3")).toBe(3);
    expect(readRows(ats, "t0")).toBe(0);
    expect(readRows(ats, null)).toBe(0);
  });
});
