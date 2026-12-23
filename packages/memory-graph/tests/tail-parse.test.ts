import { describe, expect, it } from "vitest";
import { memoryParsePrefix, parseMemorySourceRecords, parseMemorySourceTail } from "../src/index.js";

const entry = (id: string, title: string, body = "- fact") => `<!-- space-memory:id=${id} -->\n## 2026-12-22 - ${title}\n\n${body}\n`;
const source = (content: string) => ({ path: "/opt/spaceapp/docs/space_memory_2026-12.md", kind: "MONTHLY" as const, content });
/** What the reader keeps from `before`, then the records of `after` it would serve; null when it has to parse the whole file. */
function reread(before: string, after: string) {
  const records = parseMemorySourceRecords(source(before));
  const prefix = memoryParsePrefix(before, records);
  if (!prefix) return null;
  const kept = records.slice(0, prefix.count);
  const tail = parseMemorySourceTail(source(after), prefix, kept);
  return tail && [...kept, ...tail];
}
const before = `# December\n\n${entry("memory:one", "One")}\n${entry("memory:two", "Two Ελληνικά 🚀")}\n${entry("memory:three", "Three")}`;

describe("parse of the appended part only", () => {
  it.each([
    ["one more entry", `${before}\n${entry("memory:four", "Four")}`],
    ["text added to the last entry", `${before}- more of three\n\n### Detail\n\n${entry("memory:four", "Four")}`],
    ["an entry without a marker", `${before}\n## 2026-12-22 - By hand\n\nnote\n`],
    ["a repeated id with another body, and an exact repeat", `${before}\n${entry("memory:one", "One", "- other")}\n${entry("memory:two", "Two Ελληνικά 🚀")}`],
    ["the last entry removed", before.slice(0, before.lastIndexOf("<!--"))]
  ])("gives the records of a full parse: %s", (_name, after) => {
    const records = reread(before, after);
    expect(records).toEqual(parseMemorySourceRecords(source(after)));
  });

  it("keeps an unclosed fence in the last entry open over what follows", () => {
    const open = `${before}\n${entry("memory:four", "Four", "```")}`;
    const after = `${open}\n${entry("memory:five", "Five")}`;
    expect(reread(open, after)).toEqual(parseMemorySourceRecords(source(after)));
  });

  it("asks for a full parse when earlier text changed or a link definition can reach it", () => {
    expect(reread(before, before.replace("One", "Changed"))).toBeNull();
    expect(reread(before, before.slice(0, 40))).toBeNull();
    expect(reread(before, `${before}\n[Two]: /x\n`)).toBeNull();
    expect(reread(entry("memory:one", "One"), entry("memory:one", "One"))).toBeNull();
  });
});
