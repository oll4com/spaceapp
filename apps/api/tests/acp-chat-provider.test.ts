import { describe, expect, it } from "vitest";
import { acpChatProviderAdapters, cliChatProviderRuntimeId } from "../src/chat-providers.js";
import { cliRuntimeDescriptors } from "../src/cli-runtime-descriptors.js";

describe("ACP Chat providers", () => {
  it("offers only allowlisted runtimes and follows each runtime's own state and toggle", async () => {
    const asked: string[] = [];
    const adapters = acpChatProviderAdapters(async (runtimeId) => {
      asked.push(runtimeId);
      return { enabled: false, reason: `${runtimeId} off` };
    });
    const allowlisted = cliRuntimeDescriptors.filter((descriptor) => descriptor.acpArgs).map((descriptor) => descriptor.id);
    expect(allowlisted).toContain("cli:opencode");
    expect(adapters.map((adapter) => adapter.providerId)).toEqual(allowlisted.map((id) => `acp:${id}`));
    const opencode = adapters.find((adapter) => adapter.providerId === "acp:cli:opencode")!;
    expect(opencode).toMatchObject({ providerName: "OpenCode (ACP)", configIdPrefix: "acp:cli:opencode-v1|" });
    expect(await opencode.loadCatalog()).toEqual({ models: [], current: null, error: "cli:opencode off" });
    expect(asked).toContain("cli:opencode");
    expect(cliChatProviderRuntimeId("acp:cli:opencode")).toBe("cli:opencode");
  });

  it("lists the agent's default model while its runtime is ready", async () => {
    const [adapter] = acpChatProviderAdapters(async () => ({ enabled: true, reason: null }));
    expect((await adapter!.loadCatalog()).models.map((model) => model.id)).toEqual(["auto"]);
  });
});
