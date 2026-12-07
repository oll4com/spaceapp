import { describe, expect, it } from "vitest";
import { mergeTranscriptText } from "../src/features/live-pane/live-transcript.js";

describe("mergeTranscriptText", () => {
  it("returns the current text when the incoming text is empty", () => {
    expect(mergeTranscriptText("Hello world", "")).toBe("Hello world");
  });

  it("returns the incoming text when the current text is empty", () => {
    expect(mergeTranscriptText("", "Hello world")).toBe("Hello world");
  });

  it("returns the incoming text when the current text is whitespace only", () => {
    expect(mergeTranscriptText("   ", "Hello world")).toBe("Hello world");
  });

  it("returns the current text when the incoming text is whitespace only", () => {
    expect(mergeTranscriptText("Hello world", "   ")).toBe("Hello world");
  });

  it("returns the current text for identical texts", () => {
    expect(mergeTranscriptText("Hello world", "Hello world")).toBe("Hello world");
  });

  it("keeps the current text, as given, when both sides trim to the same words", () => {
    // The equality check runs on trimmed text, but the current string is returned untouched.
    expect(mergeTranscriptText("  Hello world  ", "Hello world")).toBe("  Hello world  ");
  });

  it("returns the incoming text, as given, when it extends the current text", () => {
    expect(mergeTranscriptText("Hello wor", "Hello world is big")).toBe("Hello world is big");
    expect(mergeTranscriptText("Hello wor", "  Hello world is big  ")).toBe("  Hello world is big  ");
  });

  it("keeps the current text when it already starts with the incoming text", () => {
    expect(mergeTranscriptText("Hello world is big", "Hello world")).toBe("Hello world is big");
  });

  it("merges a case-insensitive overlap between the two texts", () => {
    // "Hello wor" ends and "World is big" starts with the same three letters, ignoring case.
    expect(mergeTranscriptText("Hello wor", "World is big")).toBe("Hello world is big");
  });

  it("keeps the current text casing when merging an overlap", () => {
    expect(mergeTranscriptText("Hello WOR", "world is big")).toBe("Hello WORld is big");
  });

  it("merges an overlap of exactly two characters", () => {
    // The overlap search stops at length 2, so a two-character suffix still merges.
    expect(mergeTranscriptText("Hello", "lo world")).toBe("Hello world");
  });

  it("does not merge a one-character overlap", () => {
    // Only the shared "o" would connect the two texts; the loop never tests length 1,
    // so the texts are concatenated as given instead.
    expect(mergeTranscriptText("Hello", "o world")).toBe("Helloo world");
  });

  it("merges the longest matching overlap first", () => {
    // "aaaa" overlaps over four characters; a shortest-first search would keep one "a" too many.
    expect(mergeTranscriptText("xxaaaa", "aaaayy")).toBe("xxaaaayy");
  });

  it("concatenates both texts, as given, when there is no overlap", () => {
    expect(mergeTranscriptText("Hello", "World")).toBe("HelloWorld");
    expect(mergeTranscriptText("Hello ", " World")).toBe("Hello  World");
  });
});
