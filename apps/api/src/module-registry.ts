import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { SpaceStore } from "@space/runtime";
import { defaultOnModuleIds, optionalModuleIds, type OptionalModuleId, type SpaceApiConfig } from "./config.js";
import { managedBox } from "./app-version.js";
import { sendApiError } from "./http-errors.js";
import { recordAudit } from "./request-audit.js";
import { parseBody } from "./route-parsing.js";
import { downloadBinary, moduleBinaries, ModuleDownloadError, moduleFilesBytes, moduleFilesDir, removeModuleFiles, type ModuleBinary } from "./module-downloads.js";

// SpaceApp Native Phase 6 (plan clipboard:h1Gkm3AUkEMV): the manifest of each SPACE_OPTIONAL_MODULES module. The guard
// (tests/module-registry.test.ts) holds `routes` to the register calls each module gates and `web` to its web surfaces.

type Platform = "linux" | "darwin" | "win32";
export interface ModuleManifest {
  title: string;
  description: string;
  dependsOn: OptionalModuleId[];
  /** What runs while it is on, beyond its routes (timers, pollers, other processes). */
  services: string[];
  /** Downloaded into <data>/modules/<id> when turned on (module-downloads.ts); none yet. */
  binaries: Partial<Record<Platform, ModuleBinary[]>>;
  /** The licence feature that unlocks it (Phase 7, Stripe Features). */
  entitlement: string;
  platforms: Platform[];
  /** A server installation's own surface: never offered on the desktop. */
  serverOnly: boolean;
  /** Route register functions called only while the module is on. */
  routes: string[];
  /** apps/web/src/features folders that belong to it. */
  web: string[];
}

const ALL: Platform[] = ["linux", "darwin", "win32"];
const manifestOf = (title: string, description: string, routes: string[], web: string[], more: Partial<ModuleManifest> = {}): ModuleManifest => ({
  title, description, dependsOn: [], services: [], binaries: {}, entitlement: "", platforms: ALL, serverOnly: false, routes, web, ...more
});

export const MODULES = {
  games: manifestOf("Games", "Asteroids, chess and model benchmarks.", ["registerBenchmarkRoutes", "registerChessBenchmarkRoutes", "registerAsteroidsDirectorRoutes"], ["asteroids", "benchmark"]),
  "job-copilot": manifestOf("Job Copilot", "Finds jobs and applies in the pane's browser.", ["registerJobApplyRoutes"], ["job-apply-pane"], { services: ["Job mail triage"], dependsOn: ["browser"] }),
  "mail-copilot": manifestOf("Mail Copilot", "Sorts and answers your mail.", ["registerMailCopilotRoutes"], ["mail-copilot-pane"], { services: ["Mailbox sync"] }),
  "marketing-copilot": manifestOf("Marketing Copilot", "Plans and posts to your social accounts.", ["registerMarketingCopilot"], ["marketing-copilot-pane"], { dependsOn: ["browser"] }),
  "freelance-copilot": manifestOf("Freelance Copilot", "Finds freelance work and drafts proposals.", ["registerFreelanceCopilot"], ["freelance-copilot-pane"], { dependsOn: ["browser"] }),
  design: manifestOf("Design", "Graphics in social and banner sizes.", ["registerDesign"], ["design-pane"]),
  "app-studio": manifestOf("App Studio", "Builds and tests apps in their own workspace.", ["registerAppStudio"], ["app-studio-pane"]),
  video: manifestOf("Video", "Cuts and captions videos.", ["registerVideo"], ["video-pane"]),
  "security-copilot": manifestOf("Security Copilot", "Scans your projects and machines for security problems.", ["registerSecurityCopilot"], ["security-copilot-pane"]),
  "monitoring-copilot": manifestOf("Monitoring Copilot", "Watches services and machines and reports problems.", ["registerMonitoringCopilot"], ["monitoring-copilot-pane"]),
  "engineer-copilot": manifestOf("Engineer Copilot", "Runs a lead and worker panes on your projects.", ["registerEngineerCopilot"], ["engineer-copilot-pane"]),
  "mail-campaigns": manifestOf("Mail Campaigns", "Newsletters and campaigns you approve before they send.", ["registerMailCampaigns"], []),
  channels: manifestOf("Channels", "Talk to Dot from Telegram and Discord.", [], [], { services: ["Telegram and Discord pollers", "Channel sweep"] }),
  telegram: manifestOf("Telegram notifications", "A Telegram message when work finishes.", ["registerTelegramRoutes"], ["telegram-integration"]),
  waitlist: manifestOf("Waitlist", "The public waitlist form of a SpaceApp site.", ["registerPublicWaitlistRoute"], [], { serverOnly: true, platforms: ["linux"] }),
  "desktop-updates": manifestOf("Desktop updates", "Serves desktop app releases to other computers.", ["registerDesktopReleaseRoutes"], [], { serverOnly: true, platforms: ["linux"] }),
  browser: manifestOf("Browser", "Browser panes for you and your agents, with their frames and Teleport.",
    ["registerPaneBrowserRoutes", "registerPaneBrowserFrameRoutes", "registerPaneBrowserTeleportRoutes"], ["browser-pane"], { services: ["Browser host"] })
} satisfies Record<OptionalModuleId, ModuleManifest>;

for (const [id, manifest] of Object.entries(MODULES)) manifest.entitlement ||= `module:${id}`;

/** The modules a change leaves on: turning one on adds what it depends on; turning one off that another needs is refused. */
export function nextModules(current: ReadonlySet<OptionalModuleId>, id: OptionalModuleId, enabled: boolean): { modules: Set<OptionalModuleId> } | { neededBy: OptionalModuleId[] } {
  const next = new Set(current);
  if (enabled) {
    const add = (one: OptionalModuleId) => { if (!next.has(one)) { next.add(one); MODULES[one].dependsOn.forEach(add); } };
    add(id);
    return { modules: next };
  }
  const neededBy = [...current].filter((other) => other !== id && (MODULES[other].dependsOn as OptionalModuleId[]).includes(id));
  if (neededBy.length) return { neededBy };
  next.delete(id);
  return { modules: next };
}

export const MODULES_RESTART_EXIT_CODE = 75;

/**
 * The desktop app (SPACE_LOCAL_AUTH_SECRET) and a public install turn modules on from the UI. A public install that names its
 * modules in SPACE_OPTIONAL_MODULES ("none" is the installer's default) keeps them from there, as does a Nous Cloud box or any other server.
 */
export const modulesChangeable = (env: NodeJS.ProcessEnv) => Boolean(env.SPACE_LOCAL_AUTH_SECRET) ||
  (env.SPACE_PUBLIC_DISTRIBUTION === "true" && ["", "none"].includes(env.SPACE_OPTIONAL_MODULES?.trim().toLowerCase() ?? "") &&
    !managedBox({ nousCloudGatewayUrl: env.SPACE_NOUS_CLOUD_GATEWAY_URL, nousCloudGatewayKeyFile: env.SPACE_NOUS_CLOUD_GATEWAY_KEY_FILE }));

/** The owner's account, whose settings keep the modules (on the desktop, the one local-auth.ts signs in). */
async function moduleOwnerId(store: SpaceStore): Promise<string> {
  return (await store.getOwnerCredentials())?.user.id ?? "user:operator";
}

/** The saved choice, or null when nobody chose (SPACE_OPTIONAL_MODULES then decides); unknown ids are dropped. */
export async function storedModules(store: SpaceStore): Promise<Set<OptionalModuleId> | null> {
  const saved = (await store.getUserSettings(await moduleOwnerId(store))).optionalModules;
  // A default-on module is off only when saved as "!id", so a choice saved before it was split out keeps it on.
  return saved ? new Set(optionalModuleIds.filter((id) => saved.includes(id) || (defaultOnModuleIds.includes(id) && !saved.includes(`!${id}`)))) : null;
}

export function registerModuleRoutes(app: FastifyInstance, options: {
  store: SpaceStore;
  config: Pick<SpaceApiConfig, "optionalModules">;
  routeOptions: Pick<RouteShorthandOptions, "config">;
  env?: NodeJS.ProcessEnv;
  /** Ends this API so the supervisor starts it again with the new routes (the panes live in their own host). */
  restart?: () => void;
}) {
  const { store, config } = options;
  const env = options.env ?? process.env;
  // 75 (EX_TEMPFAIL) tells the supervisor this exit was asked for, so it may restart at once without growing its backoff.
  const restart = options.restart ?? (() => process.exit(MODULES_RESTART_EXIT_CODE));
  const platform = process.platform as Platform;
  const dataRoot = env.SPACE_HOST_INSTALL_ROOT;
  const view = async () => ({
    changeable: modulesChangeable(env),
    modules: await Promise.all(optionalModuleIds.map(async (id) => {
      const { routes: _routes, web: _web, binaries, ...manifest } = MODULES[id];
      const files = binaries[platform] ?? [];
      return { id, ...manifest, enabled: config.optionalModules.has(id), available: !modulesChangeable(env) || (!manifest.serverOnly && manifest.platforms.includes(platform)),
        downloadBytes: files.reduce((sum, file) => sum + file.size, 0), downloadedBytes: dataRoot ? await moduleFilesBytes(dataRoot, id) : 0 };
    }))
  });
  app.get("/api/admin/modules", options.routeOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Modules require the ADMIN role.");
    return view();
  });
  app.put("/api/admin/modules/:id", options.routeOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Modules require the ADMIN role.");
    if (!modulesChangeable(env)) return sendApiError(reply, 409, "MODULES_FROM_ENVIRONMENT", "SPACE_OPTIONAL_MODULES sets the modules on this server.");
    const { id } = parseBody(z.object({ id: z.enum(optionalModuleIds) }), request.params);
    const { enabled } = parseBody(z.object({ enabled: z.boolean() }), request.body);
    const manifest = MODULES[id];
    if (enabled && (manifest.serverOnly || !manifest.platforms.includes(platform))) return sendApiError(reply, 409, "MODULE_UNAVAILABLE", `${manifest.title} does not run on this computer.`);
    const next = nextModules(config.optionalModules, id, enabled);
    if ("neededBy" in next) return sendApiError(reply, 409, "MODULE_NEEDED", `Turn off ${next.neededBy.map((one) => MODULES[one].title).join(", ")} first.`);
    if (enabled) {
      try {
        for (const one of next.modules) {
          const files = await moduleBinaries(one, MODULES[one].binaries[platform] ?? [], env);
          if (files.length && !dataRoot) return sendApiError(reply, 409, "MODULE_FILES_NO_DATA_DIR", "This installation has no data folder for module files.");
          for (const file of files) await downloadBinary(file, moduleFilesDir(dataRoot!, one), env);
        }
      } catch (error) {
        // A refused connection or a dropped proxy is as expected as a bad checksum: say why, keep the module off.
        const known = error instanceof ModuleDownloadError;
        return sendApiError(reply, 502, known ? error.code : "DOWNLOAD_FAILED", known ? error.message : `The download failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const off = defaultOnModuleIds.filter((one) => !next.modules.has(one)).map((one) => `!${one}`);
    await store.updateUserSettings(await moduleOwnerId(store), { optionalModules: [...next.modules, ...off] });
    await recordAudit(store, request, { action: `admin.module.${enabled ? "enabled" : "disabled"}`, targetType: "module", targetId: id, metadata: { modules: [...next.modules] } });
    // Routes are registered at start: answer first, then restart; the web waits for /api/health and reloads.
    reply.raw.once("finish", () => setTimeout(restart, 200));
    return { restarting: true, modules: [...next.modules] };
  });
  app.delete("/api/admin/modules/:id/files", options.routeOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Modules require the ADMIN role.");
    if (!modulesChangeable(env) || !dataRoot) return sendApiError(reply, 409, "MODULES_FROM_ENVIRONMENT", "Only the desktop app keeps module files.");
    const { id } = parseBody(z.object({ id: z.enum(optionalModuleIds) }), request.params);
    if (config.optionalModules.has(id)) return sendApiError(reply, 409, "MODULE_ENABLED", `Turn off ${MODULES[id].title} first.`);
    const removedBytes = await removeModuleFiles(dataRoot, id);
    await recordAudit(store, request, { action: "admin.module.files_removed", targetType: "module", targetId: id, metadata: { removedBytes } });
    return { removedBytes };
  });
}
