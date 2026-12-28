import { describe, expect, it } from "vitest";
import { parseCliModelsTsv } from "../src/chat-providers.js";
import { modelsTsv } from "../src/cli-adapters/desktop-models.js";

const fake = (answers: Record<string, string>) => (args: string[]) => Promise.resolve(answers[args.join(" ")] ?? "");

describe("desktop CLI models (the wrappers' `models` TSV)", () => {
  it("turns each CLI's own listing into the TSV the API parses", async () => {
    expect(await modelsTsv("claude", fake({}))).toBe("sonnet\tSonnet\nopus\tOpus\nfable\tFable\nhaiku\tHaiku\n");
    expect(await modelsTsv("gemini", fake({ models: "Fetching available models...\ngemini-3-pro\tGemini 3 Pro\textra\nbroken\n" }))).toBe("gemini-3-pro\tGemini 3 Pro\n");
    expect(await modelsTsv("cursor", fake({ "--disable-auto-update --list-models": "Available models\n\nauto - Auto (current)\ngpt-5 - GPT-5\n" })))
      .toBe("auto\tAuto\ngpt-5\tGPT-5\n");
    expect(await modelsTsv("grok", fake({ "--no-auto-update models": "Models:\n  * grok-5 (default)\n  * grok-5-mini\n" }))).toBe("grok-5\tgrok-5\ngrok-5-mini\tgrok-5-mini\n");
    expect(await modelsTsv("qoder", fake({ "--list-models": "Available models:\n  Auto\n  Claude (prov/claude)\n" }))).toBe("Auto\tAuto\nClaude (prov/claude)\tClaude (prov/claude)\n");
    expect(await modelsTsv("kimi", fake({ "provider list --json": JSON.stringify({ models: { a: { displayName: "A" }, k3: {}, "bad id": {} } }),
      "provider list": "Default model: k3\n" }))).toBe("k3\tk3\na\tA\n");
    const omp = await modelsTsv("omp", fake({ "models --json": JSON.stringify({ models: [{ provider: "p", id: "m", name: "M", thinking: ["low", "high"] },
      { selector: "s/x", reasoning: true }, { provider: "p", id: "m" }] }) }));
    expect(omp).toBe("p/m\tM\tlow,high\tlow\ns/x\ts/x\tauto\tauto\n");
    expect(parseCliModelsTsv(omp).map((model) => model.id)).toEqual(["p/m", "s/x"]);
  });

  it("answers nothing where the server's list comes from the gateway or a server helper, and on a failed listing", async () => {
    for (const cli of ["copilot", "deepseek", "qwen", "hermes", "droid", "codex", "opencode", "muse"]) expect(await modelsTsv(cli, fake({}))).toBe("");
    expect(await modelsTsv("kimi", fake({ "provider list --json": "not json" }))).toBe("");
  });
});
