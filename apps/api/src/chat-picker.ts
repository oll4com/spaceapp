import { join } from 'node:path';
import type { AgentRuntimeRegistry } from '@space/contracts';
import type { SpaceApiConfig } from './config.js';
import type { DailyPickerCatalog } from './daily-picker-catalog.js';
import type { SpaceAgentControl } from './space-agent.js';
import { findRuntime } from './cli-runtimes.js';
import { createCliModelsExecutors } from './cli-models-executors.js';
import { cliChatRuntimeName, cliRuntimeModelsChatProviderAdapter, opencodeChatProviderAdapter, type OpenCodeControlResolver } from './chat-providers.js';

/** Cache the options; Chat still checks its own runtime toggle, credentials and quota. */
export function createChatPicker(input: {
  config: SpaceApiConfig; registry: () => Promise<AgentRuntimeRegistry>; picker: () => DailyPickerCatalog;
  codexAgentControl: SpaceAgentControl | null; resolveOpenCode: OpenCodeControlResolver;
}) {
  const {config, codexAgentControl} = input;
  const cliChatRuntimeState = async (runtimeId: string) => {
    const registry = await input.registry();
    const runtime = findRuntime(registry, runtimeId);
    if (!runtime || runtime.adapterStatus !== "ENABLED" || !runtime.detectedCommandPath) {
      return { enabled: false, reason: runtime?.statusReason ?? `${runtimeId} is not available.` };
    }
    const quotaExhausted = runtime.authState === "READY" && /quota|billing[- ]cycle|tokens/i.test(runtime.statusReason ?? "");
    if (quotaExhausted) {
      return { enabled: false, reason: runtime.statusReason ?? `${runtimeId} has no available tokens/quota.` };
    }
    return { enabled: true, reason: null };
  };
  const scheduledPicker = config.instance === "stable" && !config.publicDistribution;
  const cliModelsExecutor = createCliModelsExecutors(join(config.installRoot, "var"), scheduledPicker);
  const chatCodexModels = (daily = false) => input.picker().chatCatalog('cli:codex', async () => codexAgentControl?.listModels() ?? [], daily);
  const openCodeChat = opencodeChatProviderAdapter(input.resolveOpenCode);
  const chatOpenCodeModels = (daily = false) => input.picker().chatCatalog('cli:opencode', async () => {
    const result = await openCodeChat.loadCatalog();
    if (result.error) throw new Error(result.error);
    return result.models;
  }, daily);
  const cliChatProviderAdapters = config.cliChatTurnsEnabled
    ? config.cliChatTurnRuntimeIds.map((runtimeId) =>
        cliRuntimeModelsChatProviderAdapter({
          runtimeId,
          providerName: cliChatRuntimeName(runtimeId),
          executeModels: async () => (await cliModelsExecutor(runtimeId)()).split("\n").filter(line => {
            const id = line.split("\t", 1)[0] ?? "";
            return !id.startsWith("space-gateway") || input.picker().visible(id);
          }).join("\n"),
          resolveState: cliChatRuntimeState
        })
      )
    : [];
  return {cliChatRuntimeState, scheduledPicker, cliModelsExecutor, cliChatProviderAdapters, readCodexChatCatalog: chatCodexModels,
    openCodeChatAdapter: { ...openCodeChat, async loadCatalog() {
      try { return {models:await chatOpenCodeModels(),current:null,error:null}; }
      catch { return {models:[],current:null,error:"OpenCode model catalog is unavailable."}; }
    } },
    async refreshChat(id: string) {
      if (id === 'cli:codex' && codexAgentControl) return chatCodexModels(true);
      if (id === 'cli:opencode') return chatOpenCodeModels(true);
      if (config.cliChatTurnsEnabled && config.cliChatTurnRuntimeIds.some(runtime => runtime === id)) return cliModelsExecutor(id)(true);
    }
  };
}
