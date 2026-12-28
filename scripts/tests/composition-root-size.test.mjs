import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// The composition roots may only shrink (review 2026-10-14): new code goes into a domain module
// (docs/quality/domain-boundaries.md). After an extraction, lower the budget in
// docs/quality/composition-root-budget.json to the new size. The three big Nous files are held the same way
// (plan clipboard:ZejoseH6JnBe, docs/agents/context-economy.md): new Nous logic gets its own file under apps/api/src/nous/.
// So are the store, its Postgres adapter, the shared schemas, TerminalPane.tsx and live-session.ts (plan clipboard:NtzEOzE3Ew00 step 22, 23/12).
const root = new URL("../../", import.meta.url);
const budget = JSON.parse(readFileSync(new URL("docs/quality/composition-root-budget.json", root), "utf8"));

test("composition roots do not grow past their recorded size", () => {
  for (const [path, maxLines] of Object.entries(budget)) {
    const lines = readFileSync(new URL(path, root), "utf8").split("\n").length;
    assert.ok(lines <= maxLines, `${path} has ${lines} lines; its budget is ${maxLines}. Move the new code into a domain module (Nous: its own file under apps/api/src/nous/).`);
  }
});
