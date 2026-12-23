import { describe, expect, it } from "vitest";
import { memoryEntryText } from "../src/memory-entry-text.js";

describe("memoryEntryText", () => {
  it("unwraps what memory.save writes, nested lists included", () => {
    const body = "## 2026-12-22 - Space canonical memory: T\n\n- Source: Space API memory.save; trace=x.\n- created_at=2026-12-22T05:53:39.351Z\n- Tags: a, b\n- - first\n    more\n  - second\n\n  end";
    expect(memoryEntryText(body)).toEqual({ text: "- first\n  more\n- second\n\nend", tags: ["a", "b"] });
  });
  it("keeps an older entry's own text, its Tags line and list markers too", () => {
    expect(memoryEntryText("## Old note\n- Tags: x\n- one\n  two")).toEqual({ text: "- Tags: x\n- one\n  two", tags: [] });
    expect(memoryEntryText("plain")).toEqual({ text: "plain", tags: [] });
  });
});
