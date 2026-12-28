import { expect, it } from "vitest";
import { buildCliEnvironment } from "../src/cli-terminal.js";
import { getApiConfig } from "../src/config.js";

it("a public OpenCode pane asks before edits and commands; other runtimes and private installs are untouched", () => {
  const pub = getApiConfig({ SPACE_PUBLIC_DISTRIBUTION: "true" });
  expect(buildCliEnvironment(pub, { runtimeId: "cli:opencode" }).OPENCODE_CONFIG_CONTENT).toBe('{"permission":{"edit":"ask","bash":"ask"}}');
  expect(buildCliEnvironment(pub, { runtimeId: "cli:codex" }).OPENCODE_CONFIG_CONTENT).toBeUndefined();
  expect(buildCliEnvironment(getApiConfig({}), { runtimeId: "cli:opencode" }).OPENCODE_CONFIG_CONTENT).toBeUndefined();
});
