import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCliSpawnArgs } from "../src/cli-terminal.js";

const sudoers = readFileSync(new URL("../../../deploy/space-codex-vscode-parity.sudoers", import.meta.url), "utf8");
const wrapper = "/opt/spaceapp/bin/codex-vscode-parity ";
const commands = sudoers.split("\n").map(line => line.trim()).filter(line => line.startsWith(wrapper))
  .map(line => line.slice(wrapper.length).replace(/, \\$/, ""));
const allows = (args: string[]) => {
  const inner = ["--run-inner", ...args].join(" ");
  return commands.some(rule => rule.startsWith("^") ? new RegExp(rule).test(inner) : rule === inner);
};
const codex = { id: "cli:codex", commandName: "codex-vscode-parity" } as never;
const thread = "019f4434-0000-7000-8000-000000000117";
const model = { modelId: "gpt-6.2-astra", reasoningEffort: "high" };
const pins = ["0123456789abcdef".repeat(2), "fedcba9876543210".repeat(2)];

describe("Codex Azure provider picker host policy", () => {
  it.each([[null, "azure"], ...pins.flatMap(pin => [[pin, "azure"], [pin, "chatgpt"]])])("allows the actual launch, resume and provider-switch fork argv for %s %s", (pin, kind) => {
    const session = { ...model, accountProfileId: pin ? `space-gateway-${kind}-${pin}` : "space-gateway-azure" };
    for (const state of [{ codexThreadId: null }, { codexThreadId: thread },
      { codexThreadId: thread, codexResumeModelId: model.modelId, codexResumeReasoningEffort: model.reasoningEffort },
      { codexThreadId: null, codexForkThreadId: thread }]) {
      const argv = buildCliSpawnArgs(codex, { ...session, ...state });
      expect(argv.slice(0, 2)).toEqual(["--profile", pin ? `${kind === "chatgpt" ? "gateway" : "azure"}@${pin}` : "azure"]);
      expect(allows(argv), argv.join(" ")).toBe(true);
    }
  });

  it("does not admit malformed pins, other providers, extra flags or non-session commands", () => {
    const pin = pins[0];
    for (const profile of ["azure@", `azure@${pin.slice(1)}`, `azure@${pin}0`, `azure@${pin.toUpperCase()}`, "gateway", `gateway@${pin.slice(1)}`, `chatgpt@${pin}`]) {
      expect(allows(["--profile", profile, "resume", "--no-alt-screen", thread])).toBe(false);
    }
    const prefix = ["--profile", `azure@${pin}`];
    for (const rest of [["agent-tools"], ["--no-alt-screen"], ["resume", "--no-alt-screen", "not-a-thread"],
      ["resume", "--no-alt-screen", thread, "--extra"]]) expect(allows([...prefix, ...rest])).toBe(false);
    // A ChatGPT pin may start without a model (the launcher requires one only for Azure), never run other commands.
    expect(allows(["--profile", `gateway@${pin}`, "--no-alt-screen"])).toBe(true);
    for (const rest of [["agent-tools"], ["app-server"], ["--no-alt-screen", "--extra"]]) expect(allows(["--profile", `gateway@${pin}`, ...rest])).toBe(false);
  });
});
