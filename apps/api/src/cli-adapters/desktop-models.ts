// SpaceApp Native (plan clipboard:h1Gkm3AUkEMV, Phase 4): the `models` action of the desktop adapter, the TSV the server wrappers
// print (id, name[, efforts, default effort]; parseCliModelsTsv), read from the user's own CLI listing.

/** Runs the CLI with these arguments and gives its stdout ("" when it fails). */
export type ListingRunner = (args: string[]) => Promise<string>;

const row = (...columns: string[]) => `${columns.join("\t")}\n`;
const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * The model list as `deploy/<cli>-vscode-parity models` prints it. "" where the server's list comes from the Space gateway or a
 * server helper (Copilot SDK, DeepSeek, Qwen, Hermes, Droid) or from the server catalog (Codex, OpenCode): the picker then says
 * the catalog is unavailable instead of offering models this computer may not have.
 */
export async function modelsTsv(cli: string, run: ListingRunner): Promise<string> {
  switch (cli) {
    case "claude":
      return row("sonnet", "Sonnet") + row("opus", "Opus") + row("fable", "Fable") + row("haiku", "Haiku");
    case "gemini":
      return lines(await run(["models"])).filter((line) => !line.startsWith("Fetching available models"))
        .map((line) => line.split("\t")).filter((parts) => parts.length >= 2 && parts[0]).map(([id = "", name = ""]) => row(id, name)).join("");
    case "cursor":
      return lines(await run(["--disable-auto-update", "--list-models"])).flatMap((line) => {
        const match = /^(\S+) - (.+?)(?:\s+\((?:current|default)\))*$/.exec(line);
        return match?.[1] && match[2] ? [row(match[1], match[2])] : [];
      }).join("");
    case "grok":
      return lines(await run(["--no-auto-update", "models"])).flatMap((line) => {
        const id = /^\*\s*([A-Za-z0-9][A-Za-z0-9._:-]*)/.exec(line)?.[1];
        return id ? [row(id, id)] : [];
      }).join("");
    case "qoder":
      return lines(await run(["--list-models"])).slice(1).map((line) => row(line, line)).join("");
    case "kimi": {
      const [list, text] = await Promise.all([run(["provider", "list", "--json"]), run(["provider", "list"])]);
      const models = (json(list) as { models?: Record<string, { displayName?: unknown }> } | null)?.models ?? {};
      const fallback = /^Default model:\s*(\S+)/m.exec(text)?.[1] ?? "";
      return Object.entries(models).sort(([a], [b]) => Number(b === fallback) - Number(a === fallback))
        .filter(([alias]) => /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(alias))
        .map(([alias, info]) => row(alias, typeof info?.displayName === "string" && info.displayName ? info.displayName : alias)).join("");
    }
    case "omp": {
      // shortcut: omp's own order, without the server's "default model first" from its config.yml; add that if the picker's default is wrong.
      const models = (json(await run(["models", "--json"])) as { models?: unknown } | null)?.models;
      const seen = new Set<string>();
      return (Array.isArray(models) ? models as Array<Record<string, unknown>> : []).flatMap((model) => {
        const id = String(model.selector || (model.provider ? `${String(model.provider)}/${String(model.id)}` : model.id || ""));
        if (!id || seen.has(id)) return [];
        seen.add(id);
        const efforts = Array.isArray(model.thinking) && model.thinking.length ? model.thinking.join(",") : model.reasoning ? "auto" : "";
        return [row(id, String(model.name || id), efforts, efforts ? (efforts.split(",").includes("auto") ? "auto" : efforts.split(",")[0] ?? "") : "")];
      }).join("");
    }
    default:
      return "";
  }
}

/** `cursor-agent status` exits 0 either way and says it only in words. */
export const cursorSignedOut = (stdout: string): boolean => /not logged in/i.test(stdout);
