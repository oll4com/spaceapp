import { stableInstanceDefaults } from "@space/contracts";
import type { AzureRoom } from "./azure-account-credits.js";
import type { AzureCodexCapability } from "./providers/key-pools/azure-codex-catalog.js";

// The Gateway unit has ProtectHome=yes. Only the API reads this instance's billing and catalog files.
function azureInternalRows(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch, route: 'azure-sponsorship-room' | 'azure-codex-capabilities') {
  const port = Number(env.SPACE_API_PORT ?? (env.SPACE_INSTANCE === "dev" ? 0 : stableInstanceDefaults.apiPort));
  return async () => {
    if (!env.SPACE_INTERNAL_API_TOKEN || !Number.isInteger(port) || port < 1 || port > 65535 ||
        (env.SPACE_INSTANCE === "dev" && port === stableInstanceDefaults.apiPort)) return [];
    try {
      const res = await fetchImpl(`http://127.0.0.1:${port}/api/internal/gateway/${route}`, {
        headers: { "x-space-internal-token": env.SPACE_INTERNAL_API_TOKEN }, redirect: "error", signal: AbortSignal.timeout(5_000) });
      if (!res.ok) return [];
      const rows: unknown = await res.json();
      return Array.isArray(rows) ? rows : [];
    } catch { return []; }
  };
}

export function azureRoomClient(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = fetch) {
  const read = azureInternalRows(env, fetchImpl, 'azure-sponsorship-room');
  return async (ids: string[]) => {
    const room = new Map<string, AzureRoom>(), scope = new Set(ids);
    if (!scope.size) return room;
    for (const row of await read()) {
      if (scope.has(row?.id) && typeof row.fraction === 'number' && Number.isFinite(row.fraction) && row.fraction > 0 && row.fraction <= 1 &&
          (row.resource === null || (typeof row.resource === 'string' && /^[a-z0-9-]+$/.test(row.resource)))) room.set(row.id,{fraction:row.fraction,resource:row.resource,...(typeof row.leftUsd === 'number' && Number.isFinite(row.leftUsd) && row.leftUsd >= 0 ? {leftUsd:row.leftUsd} : {})});
    }
    return room;
  };
}

export function azureCodexCapabilitiesClient(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = fetch) {
  const read = azureInternalRows(env, fetchImpl, 'azure-codex-capabilities');
  return async () => {
    const capabilities = new Map<string, AzureCodexCapability>();
    for (const row of await read()) {
      if (typeof row?.id !== 'string' || typeof row.model !== 'string' || (row.version !== undefined && typeof row.version !== 'string') ||
          !Array.isArray(row.efforts) || !row.efforts.every((e: unknown) => typeof e === 'string' && /^[\w][\w.-]*$/.test(e))) continue;
      capabilities.set(row.id, { model:row.model, version:row.version, efforts:row.efforts });
    }
    return capabilities;
  };
}
