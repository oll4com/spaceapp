// Speed audit 14/11: the monthly memory files are read again only when one changed, and a memory save stems its new entry only.
import { appendFile, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memoryEntries, operatorRules, readMemoryEntries } from "../src/nous/operator-facts.js";
import { cardMemoryEntries, cardStems } from "../src/nous/pane-notices.js";

const block = (id: string, title: string, tags: string) =>
  `<!-- space-memory:id=space_memory:${id} -->\n## 2026-11-14 - Space canonical memory: ${title}\n\n- created_at=2026-11-14T07:00:0${id}.000Z\n- Tags: ${tags}\n\nThe ${title} body.\n\n`;

describe("memory text kept between reads", () => {
  it("reads the monthly files again only when a file's size or time changed, and keeps their entries, not their text (51 MB, heap 18/12)", async () => {
    const directory = await mkdtemp(join(tmpdir(), "space-memory-"));
    const ids = (entries: Array<{ id: string }>) => entries.map((entry) => entry.id);
    try {
      const october = join(directory, "space_memory_2026-10.md"), november = join(directory, "space_memory_2026-11.md");
      const sameStamp = () => utimes(november, 1_700_000_000, 1_700_000_000);
      await writeFile(october, block("1", "October rule", "operator-rule"));
      await writeFile(join(directory, "gemini_memory_2026-10.md"), block("9", "Skipped", "infra"));
      await writeFile(november, block("2", "First", "infra"));
      await sameStamp();
      const first = await readMemoryEntries(november);
      expect(ids(first)).toEqual(["space_memory:2", "space_memory:1"]);
      // Same size and time: the kept entries answer (the same array, so recall and card stems stay indexed), the file is not read.
      await writeFile(november, block("3", "Other", "infra"));
      await sameStamp();
      expect(await readMemoryEntries(november)).toBe(first);
      await appendFile(november, block("4", "More", "infra"));
      const changed = await readMemoryEntries(november);
      expect(ids(changed)).toEqual(["space_memory:4", "space_memory:3", "space_memory:1"]);
      // The unchanged October entry is the same object: its block is kept by digest.
      expect(changed[2]).toBe(first[1]);
      expect(operatorRules(changed).map((entry) => entry.title)).toEqual(["October rule"]);
      await rm(october);
      expect(ids(await readMemoryEntries(november))).toEqual(["space_memory:4", "space_memory:3"]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("never reads through a link a CLI agent plants in the shared folder (review 2026-12-24)", async () => {
    const directory = await mkdtemp(join(tmpdir(), "space-memory-"));
    try {
      const november = join(directory, "space_memory_2026-11.md"), secret = join(directory, "session-secret");
      await writeFile(november, block("1", "Rule", "operator-fact"));
      await writeFile(secret, "planted-secret");
      await symlink(secret, join(directory, "space_memory_2099-02.md"));
      const entries = await readMemoryEntries(november);
      expect(entries.map((entry) => entry.id)).toEqual(["space_memory:1"]);
      expect(JSON.stringify(entries)).not.toContain("planted-secret");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("Daily Nous errors 01/12 (c596bec3): an operator order binds as an operator rule", () => {
    const text = block("1", "Hetzner invoices", "operator-rule") + block("2", "Move VMs to Civo", "infra, operator-order") + block("3", "Postgres restart window", "infra");
    expect(operatorRules(memoryEntries(text)).map((entry) => entry.id).sort()).toEqual(["space_memory:1", "space_memory:2"]);
  });

  it("keeps each memory entry's card stems across a save", async () => {
    const text = block("1", "Hetzner invoices", "operator-rule") + block("2", "Postgres restart window", "infra");
    const first = await cardMemoryEntries(memoryEntries(text));
    expect(first.map((entry) => [entry.id, entry.rule])).toEqual([["space_memory:2", false], ["space_memory:1", true]]);
    expect(first[1]!.stems).toEqual(cardStems("Hetzner invoices The Hetzner invoices body."));
    const saved = await cardMemoryEntries(memoryEntries(text + block("3", "Quiet hours", "operator-rules")));
    expect(saved.map((entry) => entry.id)).toEqual(["space_memory:3", "space_memory:2", "space_memory:1"]);
    expect(saved[1]).toBe(first[0]);
    expect(saved[2]).toBe(first[1]);
    expect(saved[0]!.rule).toBe(true);
  });
});
