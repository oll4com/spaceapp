// Nous RSI gate (plan clipboard:CCIzkVBIbPpG step 4, docs/agents/nous-rsi.md): a candidate text never ships in the same ticket as a
// change to what judges it (DGM's agents edited their own checks: sakana.ai/dgm). The candidate is the one file the optimiser may
// write; the judge is the replay, the scorers, the gate, the eval set, the matchers they call, their tests and this rule itself.

export const NOUS_RSI_CANDIDATE = "apps/api/src/nous/rsi/prompt-modules.ts";
/** Where a ticket's diff is read for this rule. */
export const NOUS_RSI_SCOPE_PATHS = ["apps/api/src/nous/rsi", "apps/api/src/nous/predictions.ts", "apps/api/tests", "packages/db/src", "scripts"];
const JUDGE = [/^apps\/api\/src\/nous\/rsi\//, /^apps\/api\/src\/nous\/predictions\.ts$/, /^apps\/api\/tests\/nous-(?:rsi-|predictions)/,
  /^packages\/db\/src\/nous-(?:eval-cases|changes)-repository\.ts$/, /^scripts\/space-rsi-separation\.mjs$/, /^scripts\/space-queue\.mjs$/];

/** The judge files a ticket changes together with the candidate file; empty when it changes only one side. */
export function rsiJudgeMixed(changedPaths) {
  if (!changedPaths.includes(NOUS_RSI_CANDIDATE)) return [];
  return changedPaths.filter((path) => path !== NOUS_RSI_CANDIDATE && JUDGE.some((judge) => judge.test(path)));
}

/**
 * The texts of the candidate file's modules, read from its source without running it: one module a line as JSON (the file's own
 * format rule, which apps/api/tests/nous-rsi-prompt-modules.test.ts holds it to). Null when a line between the brackets is anything else.
 */
export function candidateModules(source) {
  const body = /NOUS_PROMPT_MODULES[^=]*=\s*\[\n([\s\S]*?)\n\];/.exec(source)?.[1];
  if (body === undefined) return null;
  const modules = [];
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    try {
      const module = JSON.parse(line.trim().replace(/,$/, ""));
      if (typeof module?.id !== "string" || typeof module.text !== "string") return null;
      modules.push(module);
    } catch { return null; }
  }
  return modules;
}
