import { optionalModuleIds, type OptionalModuleId } from "./config.js";
import { MODULES, modulesChangeable } from "./module-registry.js";

/**
 * SpaceApp Native Phase 7: the modules the desktop's licence allows. The shell verifies the signed token (Ed25519, key in the binary)
 * and hands its entitlements to the services as SPACE_LICENCE_ENTITLEMENTS (comma list; "*" = every module, Early Access).
 * Null means no licence gate: a server (SPACE_OPTIONAL_MODULES decides) or a desktop whose shell sets none yet.
 */
export function licensedModules(env: NodeJS.ProcessEnv): Set<OptionalModuleId> | null {
  const raw = env.SPACE_LICENCE_ENTITLEMENTS;
  if (raw === undefined || !modulesChangeable(env)) return null;
  const entitlements = new Set(raw.split(",").map((one) => one.trim()).filter(Boolean));
  return new Set(optionalModuleIds.filter((id) => entitlements.has("*") || entitlements.has(MODULES[id].entitlement)));
}

/** The chosen modules the licence allows; the choice itself is kept, so a renewed licence turns them on again. */
export function withinLicence(modules: ReadonlySet<OptionalModuleId>, env: NodeJS.ProcessEnv): ReadonlySet<OptionalModuleId> {
  const licensed = licensedModules(env);
  return licensed ? new Set([...modules].filter((id) => licensed.has(id))) : modules;
}
