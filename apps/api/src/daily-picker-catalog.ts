import { readFile } from 'node:fs/promises';
import { cliToggleRuntimeIdSchema, gatewayModelDisabled, SPACE_INSTALL_ROOT, type GatewayPaneAvailability, type AgentRuntimeRegistry, type PaneCliModelSettings, type PaneCliSession } from '@space/contracts';
import type { SpaceStore } from '@space/runtime';
import { findCliRuntimeDescriptor } from './cli-runtime-descriptors.js';
import { createNativeCliModelCatalog } from './cli-native-model-picker.js';
import { readManagedCatalog, type ManagedCatalog } from './gateway/managed-codex-catalog.js';
import type { GatewayAdminService } from './gateway/gateway-service.js';
import { createPickerCatalogCache } from './picker-catalog-cache.js';

/** The installed ranking job is the clock. Readers never start a provider sweep. */
export function createDailyPickerCatalog(input: {
  keptPath?: string;
  gateway: () => Pick<GatewayAdminService, 'getSettings' | 'poolModels'>;
  registry: () => Promise<AgentRuntimeRegistry>;
  enabled: (runtime: string) => Promise<boolean>;
  store: Pick<SpaceStore, 'listCliAccountProfiles' | 'listActivePaneCliSessions'>;
  chat: (runtime: string) => Promise<unknown>;
  serverCatalog: (session: PaneCliSession) => Promise<unknown>;
  managed?: typeof readManagedCatalog;
  native?: ReturnType<typeof createNativeCliModelCatalog>;
  rankingPath?: string;
  scheduled?: boolean;
}) {
  const cache = createPickerCatalogCache({ keptPath:input.keptPath, freshMs: input.scheduled === false ? 86_400_000 : Infinity });
  const native = input.native ?? createNativeCliModelCatalog({ cache, scheduled:input.scheduled !== false });
  let disabled: string[] = [], inactive = new Set<string>();
  let inactiveProviders = new Set<string>();
  let policyReady = false, legacy = false;
  let pending: Promise<Summary> | undefined;
  type Summary = { refreshed: number; deferred: number; providers: number; managed: string };
  const visible = (id: string) => !gatewayModelDisabled(id, disabled) && !inactive.has(id) && !inactiveProviders.has(id.split("/", 1)[0]!);
  const filtered = (models: PaneCliModelSettings['models']) => models.filter(row => visible(row.id));
  function managed(): ManagedCatalog {
    const models = cache.peek('managed');
    if (!policyReady) return {status:'unavailable',models:[]};
    if (legacy) return {status:'legacy',models:[]};
    return models ? {status:'managed',models:filtered(models)} : {status:'unavailable',models:[]};
  }
  async function refreshManaged() {
    const result = await (input.managed ?? readManagedCatalog)();
    if (result.status === 'unavailable') throw new Error('Managed catalog unavailable.');
    legacy = result.status === 'legacy';
    if (!legacy) await cache.load('managed', async () => result.models, 'daily');
  }
  async function policy() {
    disabled = (await input.gateway().getSettings()).disabledModels;
    try {
      const path = input.rankingPath ?? `${SPACE_INSTALL_ROOT}/var/space-nous-model-ranking.json`;
      const { picker, pickerProviders } = JSON.parse(await readFile(path, 'utf8'));
      inactiveProviders = new Set(Object.entries(pickerProviders ?? {}).flatMap(([id, row]) =>
        ['disabled','unavailable'].includes((row as {status?: string})?.status ?? '') ? [id] : []));
      if (picker && typeof picker === 'object') inactive = new Set(Object.keys(picker).filter(id => picker[id]?.entry));
    } catch { /* No ranking on a fresh installation. */ }
    policyReady = true;
  }
  async function run() {
    const result: Summary = {refreshed:0,deferred:0,providers:0,managed:'unavailable'};
    const attempt = async (read: () => Promise<unknown>) => {
      try { await read(); result.refreshed++; } catch { result.deferred++; }
    };
    await attempt(policy);
    await Promise.all([attempt(refreshManaged), attempt(async () => {
      const pools = await input.gateway().poolModels(true, true);
      result.providers = pools.data.filter(row => row.models !== null && !row.error).length;
    })]);
    result.managed = managed().status;
    // Wrapper runs are serialized. Only registry paths and current profile IDs can be executed, never a key read from disk.
    for (const runtime of (await input.registry()).data) {
      const id = cliToggleRuntimeIdSchema.safeParse(runtime.id);
      if (!id.success || !runtime.detectedCommandPath || runtime.adapterStatus !== 'ENABLED' || runtime.authState !== 'READY' || !await input.enabled(runtime.id)) continue;
      const command = runtime.detectedCommandPath;
      await attempt(async () => {
        if (id.data === 'cli:opencode' || id.data === 'cli:codex') {
          for (const session of await input.store.listActivePaneCliSessions(id.data)) await attempt(() => input.serverCatalog(session));
        } else {
          const descriptor = findCliRuntimeDescriptor(id.data);
          if (!descriptor) return;
          const profiles = descriptor.accountProfileEnv ? await input.store.listCliAccountProfiles(id.data) : [];
          const ids = new Set<string | null>([null, ...profiles.map(p => p.profileId === 'main' ? null : p.profileId)]);
          for (const profile of ids) await attempt(() => native(command, profile, {force:true}));
        }
        await input.chat(id.data);
      });
    }
    return result;
  }
  return {
    async chatCatalog(id: string, read: () => Promise<PaneCliModelSettings['models']>, daily = false) {
      const models = await cache.load(`chat:${id}`, async () => {
        const models = await read();
        if (!models.length) throw new Error('Empty chat catalog.');
        return models;
      }, daily ? 'daily' : input.scheduled === false ? 'normal' : 'cold');
      return models.filter(model => (id !== 'cli:codex' && !model.id.startsWith('space-gateway')) || visible(model.id));
    },
    scheduled: input.scheduled !== false,
    native: async (...args: Parameters<typeof native>) => (await native(...args)).filter(model => !model.id.startsWith('space-gateway') || visible(model.id)),
    availability(rows: GatewayPaneAvailability) {
      return Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, {...row,
        available: row.available && !inactiveProviders.has(id), ...(disabled.length ? { disabledModels:disabled } : {})}]));
    },
    managed, visible, disabled: () => disabled,
    update(ids: string[]) { disabled = ids; },
    async bootstrap() {
      await policy();
      if (input.scheduled === false || !cache.peek('managed')) await refreshManaged();
    },
    refresh() { return pending ??= run().finally(() => { pending = undefined; }); }
  };
}
export type DailyPickerCatalog = ReturnType<typeof createDailyPickerCatalog>;
