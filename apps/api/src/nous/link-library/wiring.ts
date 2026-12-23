import { readFile } from "node:fs/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { agentLanguageOf, nousLinkMaterialSchema, nousLinkMessageSchema, nousLinkSaveSchema } from "@space/contracts";
import { InMemoryNousLinkLibraryRepository, PostgresNousLinkLibraryRepository } from "@space/db";
import { youtubeCaptions, youtubeVideoText } from "../../youtube-summary.js";
import type { NousAttachments } from "../attachments.js";
import type { NousWiringOptions } from "../wiring-options.js";
import { createNousLinkLibrary, type NousLinkLibrary } from "./library.js";
import { gatewayLinkChat } from "./model.js";
import { readLink, type LinkSourceDeps } from "./source.js";

const idParams = z.object({ id: z.string().min(1).max(80) }).strict();
interface RouteDeps {
  routeOptions: Record<string, unknown>; owner(request: FastifyRequest): Promise<string>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
}

/** Every route reads and changes only the signed-in owner's links. */
export function registerNousLinkLibraryRoutes(app: FastifyInstance, library: NousLinkLibrary, { routeOptions, owner, parseQuery }: RouteDeps): void {
  const id = (request: FastifyRequest) => parseQuery(idParams, request.params).id;
  // shortcut: the whole list in one answer, searched on the phone; page it when a library reaches thousands of links.
  app.get("/api/nous/link-library", routeOptions, async (request) => ({ links: await library.list(await owner(request)) }));
  app.post("/api/nous/link-library", routeOptions, async (request) => library.save(await owner(request), parseQuery(nousLinkSaveSchema, request.body)));
  app.get("/api/nous/link-library/:id", routeOptions, async (request) => ({ link: await library.view(await owner(request), id(request)) }));
  app.delete("/api/nous/link-library/:id", routeOptions, async (request) => library.remove(await owner(request), id(request)));
  app.post("/api/nous/link-library/:id/retry", routeOptions, async (request) => ({ link: await library.retry(await owner(request), id(request)) }));
  app.post("/api/nous/link-library/:id/material", routeOptions, async (request) =>
    ({ link: await library.addMaterial(await owner(request), id(request), parseQuery(nousLinkMaterialSchema, request.body)) }));
  app.post("/api/nous/link-library/:id/messages", routeOptions, async (request) =>
    ({ link: await library.say(await owner(request), id(request), parseQuery(nousLinkMessageSchema, request.body)) }));
}

/** The library outside the Nous composition root: its repository, routes and worker (dev and stable each on their own rows). */
export function wireNousLinkLibrary(app: FastifyInstance, deps: RouteDeps & Pick<NousWiringOptions, "store" | "notifications" | "config"> & {
  databaseUrl: string | null; page: LinkSourceDeps["page"]; attachments: Pick<NousAttachments, "file" | "text">;
}): void {
  const { attachments, store } = deps;
  const { gatewayUrl = "", codexLbKeyFile: keyFile = null, videoWorkRoot, videoToolsDir } = deps.config;
  const greek = async (owner: string) => agentLanguageOf(await store.getUserSettings(owner)) === "el";
  const repository = deps.databaseUrl ? PostgresNousLinkLibraryRepository.fromConnectionString(deps.databaseUrl) : new InMemoryNousLinkLibraryRepository();
  const library = createNousLinkLibrary({
    repository, language: async (owner) => await greek(owner) ? "Greek" : "English", warn: (error, message) => app.log.warn({ err: error }, message),
    ready: async (owner, link) => deps.notifications.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "NOUS", kind: "NOUS_LINK_READY", severity: "ATTENTION",
      title: await greek(owner) ? "Η ανάλυση του συνδέσμου είναι έτοιμη" : "The link's analysis is ready", body: link.title ?? link.url,
      link: { surface: "nous", target: `link:${link.id}` }, dedupeKey: `nous:link:${link.id}`, payload: {}, telegram: null }, { realert: true }),
    chat: gatewayLinkChat({ gatewayUrl, keyFile }),
    read: (url) => readLink(url, { page: deps.page,
      captions: async (videoId) => videoWorkRoot && videoToolsDir ? youtubeCaptions({ workRoot: videoWorkRoot, toolsDir: videoToolsDir, videoId }) : null,
      watch: async (videoId) => (await youtubeVideoText({ gatewayUrl, keyFile, videoId, kind: "transcript" })).text }),
    async material(owner, attachmentId) {
      const { attachment, path, mimeType } = await attachments.file(owner, attachmentId, true);
      return attachment.kind === "IMAGE" ? { mimeType, data: await readFile(path) } : { text: (await attachments.text(owner, attachmentId)).text };
    }
  });
  registerNousLinkLibraryRoutes(app, library, deps);
  let timer: ReturnType<typeof setInterval> | null = null;
  // The sweep takes up a retry that is due and work a restart left behind.
  app.addHook("onReady", async () => { (timer = setInterval(library.kick, 60_000)).unref?.(); });
  app.addHook("onClose", async () => {
    if (timer) clearInterval(timer);
    await library.close(5_000).catch((error: unknown) => app.log.warn({ err: error }, "Link library work was not handed over."));
    await repository.dispose();
  });
}
