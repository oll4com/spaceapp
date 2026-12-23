import { randomBytes } from "node:crypto";
import { chmod, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { createSpacePgPool } from "@space/db";
import type { NousDecision } from "@space/contracts";
import type { NewNousDecision } from "@space/db";

// Plan clipboard:coWUp-NOwDb6 step 10: static sites an agent publishes after the operator's yes, served by nginx from
// <root>/<slug>/ on <slug>.<SPACE_PUBLIC_SITES_DOMAIN> (deploy/nginx/space-sites.conf); nothing here is ever served by the Space origin.
const HOSTNAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// The install's sites host from the env; a missing or malformed value falls back to sites.localhost (loopback, never someone else's host).
export function publicSitesDomain(env: NodeJS.ProcessEnv = process.env) {
  const value = env.SPACE_PUBLIC_SITES_DOMAIN?.trim().toLowerCase().replace(/^\.+|\.+$/g, "") ?? "";
  return HOSTNAME.test(value) ? value : "sites.localhost";
}
export const PUBLIC_SITE_DEFAULT_DAYS = 30;
// Technical bounds (one upload request, disk): a bigger site goes as Agent Files instead.
export const PUBLIC_SITE_MAX_FILES = 500;
export const PUBLIC_SITE_MAX_BYTES = 100 * 1024 * 1024;
const DAY_MS = 86_400_000;
// What a static site may hold: pages, styles, scripts, data, images and fonts (the CLI checks the same list first).
export const PUBLIC_SITE_EXTENSIONS = new Set(["html", "htm", "css", "js", "mjs", "json", "txt", "xml", "webmanifest", "map",
  "svg", "png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "woff", "woff2", "ttf", "otf"]);
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

export type PublicSiteStatus = "PENDING" | "LIVE" | "EXPIRED" | "DELETED";
export interface PublicSite {
  id: string; slug: string; ownerId: string; title: string; sourcePath: string; status: PublicSiteStatus; decisionId: string | null;
  fileCount: number; byteSize: number; expiresAt: string; createdAt: string; publishedAt: string | null;
}
type Patch = Partial<Pick<PublicSite, "status" | "decisionId" | "expiresAt" | "publishedAt">>;

export interface PublicSitesRepository {
  insert(site: PublicSite): Promise<void>;
  get(id: string): Promise<PublicSite | null>;
  list(owner: string): Promise<PublicSite[]>;
  /** Every PENDING or LIVE site: what the sweep reads. */
  open(): Promise<PublicSite[]>;
  /** The patch only while the site is in one of `from`; null when it moved meanwhile. */
  update(id: string, patch: Patch, from: PublicSiteStatus[]): Promise<PublicSite | null>;
  decisionStatus(decisionId: string): Promise<NousDecision["status"] | null>;
}

/** A site file's path inside the site, as sent: relative, plain segments, an allowed extension; null for anything else. */
export function safeSitePath(raw: string): string | null {
  const parts = raw.split("/");
  if (!parts.length || parts.length > 16 || !parts.every((part) => SEGMENT.test(part) && part !== "." && part !== "..")) return null;
  return PUBLIC_SITE_EXTENSIONS.has(path.extname(raw).slice(1).toLowerCase()) ? parts.join("/") : null;
}

export function publicSiteSlug(title: string): string {
  const words = title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return `${words || "site"}-${randomBytes(4).toString("hex")}`;
}

export const publicSiteUrl = (slug: string) => `https://${slug}.${publicSitesDomain()}/`;

const COLUMNS = "id, slug, owner_id, title, source_path, status, decision_id, file_count, byte_size, expires_at, created_at, published_at";
const iso = (value: unknown) => value == null ? null : new Date(value as string).toISOString();
const fromRow = (r: Record<string, unknown>): PublicSite => ({ id: String(r.id), slug: String(r.slug), ownerId: String(r.owner_id), title: String(r.title),
  sourcePath: String(r.source_path), status: r.status as PublicSiteStatus, decisionId: r.decision_id == null ? null : String(r.decision_id),
  fileCount: Number(r.file_count), byteSize: Number(r.byte_size), expiresAt: iso(r.expires_at)!, createdAt: iso(r.created_at)!, publishedAt: iso(r.published_at) });

export class PostgresPublicSitesRepository implements PublicSitesRepository {
  private readonly pool: ReturnType<typeof createSpacePgPool>;
  constructor(url: string) { this.pool = createSpacePgPool(url, { max: 2 }); }
  async insert(s: PublicSite) {
    await this.pool.query(`INSERT INTO public_sites (${COLUMNS}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [s.id, s.slug, s.ownerId, s.title, s.sourcePath, s.status, s.decisionId, s.fileCount, s.byteSize, s.expiresAt, s.createdAt, s.publishedAt]);
  }
  async get(id: string) { const r = (await this.pool.query(`SELECT ${COLUMNS} FROM public_sites WHERE id = $1`, [id])).rows[0]; return r ? fromRow(r) : null; }
  async list(owner: string) { return (await this.pool.query(`SELECT ${COLUMNS} FROM public_sites WHERE owner_id = $1 ORDER BY created_at DESC`, [owner])).rows.map(fromRow); }
  async open() { return (await this.pool.query(`SELECT ${COLUMNS} FROM public_sites WHERE status IN ('PENDING', 'LIVE')`)).rows.map(fromRow); }
  async update(id: string, patch: Patch, from: PublicSiteStatus[]) {
    const r = (await this.pool.query(`UPDATE public_sites SET status = COALESCE($2, status), decision_id = COALESCE($3, decision_id),
      expires_at = COALESCE($4, expires_at), published_at = COALESCE($5, published_at) WHERE id = $1 AND status = ANY($6) RETURNING ${COLUMNS}`,
    [id, patch.status ?? null, patch.decisionId ?? null, patch.expiresAt ?? null, patch.publishedAt ?? null, from])).rows[0];
    return r ? fromRow(r) : null;
  }
  async decisionStatus(decisionId: string) {
    return ((await this.pool.query("SELECT status FROM nous_decisions WHERE id = $1", [decisionId])).rows[0]?.status as NousDecision["status"] | undefined) ?? null;
  }
}

/** Tests and installs without a database; `decisions` stands in for nous_decisions. */
export class InMemoryPublicSitesRepository implements PublicSitesRepository {
  readonly rows = new Map<string, PublicSite>();
  readonly decisions = new Map<string, NousDecision["status"]>();
  async insert(site: PublicSite) { this.rows.set(site.id, { ...site }); }
  async get(id: string) { const row = this.rows.get(id); return row ? { ...row } : null; }
  async list(owner: string) { return [...this.rows.values()].filter((row) => row.ownerId === owner).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  async open() { return [...this.rows.values()].filter((row) => row.status === "PENDING" || row.status === "LIVE"); }
  async update(id: string, patch: Patch, from: PublicSiteStatus[]) {
    const row = this.rows.get(id);
    if (!row || !from.includes(row.status)) return null;
    const next = { ...row, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value != null)) } as PublicSite;
    this.rows.set(id, next);
    return { ...next };
  }
  async decisionStatus(decisionId: string) { return this.decisions.get(decisionId) ?? null; }
}

export class PublicSiteError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) { super(message); }
}

export interface PublicSiteUpload { relativePath: string; sourcePath: string; byteSize: number }

export function createPublicSitesService(deps: {
  repository: PublicSitesRepository;
  /** <root>/<slug>/ is what nginx serves; <root>/.staging/<id>/ waits for the operator (a dot name no slug can take). */
  root: string;
  ask(input: NewNousDecision): Promise<NousDecision>;
  now?: () => Date;
}) {
  const { repository, root } = deps;
  const now = () => deps.now?.() ?? new Date();
  const stagingDir = (id: string) => path.join(root, ".staging", id);
  const liveDir = (slug: string) => path.join(root, slug);
  // Renamed away first so nginx answers 410 at once, then removed.
  async function removeDir(dir: string) {
    const trash = path.join(root, ".trash", `${path.basename(dir)}-${randomBytes(4).toString("hex")}`);
    await mkdir(path.dirname(trash), { recursive: true });
    await rename(dir, trash).then(() => rm(trash, { recursive: true, force: true }), (error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
  }
  async function ownSite(owner: string, id: string) {
    const site = await repository.get(id);
    if (!site || site.ownerId !== owner) throw new PublicSiteError(404, "PUBLIC_SITE_NOT_FOUND", "No such public site.");
    return site;
  }
  const view = (site: PublicSite) => ({ ...site, url: publicSiteUrl(site.slug) });

  return {
    view,
    async list(owner: string) { return (await repository.list(owner)).map(view); },

    /** Files the staged uploads under .staging/<id>, records PENDING and asks the operator; nothing is public before the yes. */
    async stage(input: { owner: string; roomId: string; paneId: string; title: string; request: string; sourcePath: string; days: number; uploads: PublicSiteUpload[] }) {
      const title = input.title.trim().slice(0, 200);
      const request = input.request.trim();
      if (!title) throw new PublicSiteError(400, "PUBLIC_SITE_TITLE", "Give the site a title.");
      if (!request) throw new PublicSiteError(400, "PUBLIC_SITE_NOT_REQUESTED", "A site is published only when the user asked for it: send the user's request line.");
      if (!Number.isInteger(input.days) || input.days < 1) throw new PublicSiteError(400, "PUBLIC_SITE_EXPIRY", "The expiry is a whole number of days, at least 1.");
      const paths = input.uploads.map((upload) => safeSitePath(upload.relativePath));
      const bad = paths.findIndex((entry) => entry === null);
      if (bad >= 0) throw new PublicSiteError(422, "PUBLIC_SITE_FILE_REFUSED", `${input.uploads[bad]!.relativePath.slice(0, 200)} is not a plain relative path to an allowed site file (html, css, js, json, images, fonts).`);
      if (new Set(paths).size !== paths.length) throw new PublicSiteError(422, "PUBLIC_SITE_FILE_REFUSED", "The same path was sent twice.");
      if (!paths.some((entry) => entry === "index.html")) throw new PublicSiteError(422, "PUBLIC_SITE_NO_INDEX", "A site needs an index.html at its top level.");
      const byteSize = input.uploads.reduce((sum, upload) => sum + upload.byteSize, 0);
      if (input.uploads.length > PUBLIC_SITE_MAX_FILES || byteSize > PUBLIC_SITE_MAX_BYTES) {
        throw new PublicSiteError(413, "PUBLIC_SITE_TOO_LARGE", `A site holds at most ${PUBLIC_SITE_MAX_FILES} files and ${PUBLIC_SITE_MAX_BYTES / 1024 / 1024} MiB; publish a bigger one as Agent Files.`);
      }
      const at = now();
      const site: PublicSite = { id: `psite:${randomBytes(9).toString("base64url")}`, slug: publicSiteSlug(title), ownerId: input.owner, title, sourcePath: input.sourcePath.slice(0, 1000),
        status: "PENDING", decisionId: null, fileCount: paths.length, byteSize, expiresAt: new Date(at.getTime() + input.days * DAY_MS).toISOString(), createdAt: at.toISOString(), publishedAt: null };
      const dir = stagingDir(site.id);
      await mkdir(dir, { recursive: true, mode: 0o755 });
      try {
        for (const [index, upload] of input.uploads.entries()) {
          const target = path.join(dir, paths[index]!);
          await mkdir(path.dirname(target), { recursive: true, mode: 0o755 });
          await rename(upload.sourcePath, target);
          await chmod(target, 0o644); // staged uploads are private (0600); nginx reads the site
        }
        await repository.insert(site);
      } catch (error) {
        await rm(dir, { recursive: true, force: true });
        throw error;
      }
      const listed = paths.slice().sort();
      const decision = await deps.ask({ ownerUserId: input.owner, category: "EXTERNAL", title: `Publish the site "${title.slice(0, 150)}"`,
        body: [`An agent asks to publish a static site at ${publicSiteUrl(site.slug)} until ${site.expiresAt.slice(0, 10)} (Extend or Take down in Agent Files → Public sites).`,
          `The user's request: «${request.slice(0, 500)}»`, `From ${site.sourcePath}: ${site.fileCount} files, ${(byteSize / 1024).toFixed(0)} KiB.`,
          `Files:\n${listed.slice(0, 40).map((entry) => `- ${entry}`).join("\n")}${listed.length > 40 ? `\n- … ${listed.length - 40} more (Agent Files → Public sites lists them all)` : ""}`,
          "Anyone who can reach this address can open the site; it is served without Space cookies, with no access to Space and noindex."].join("\n\n").slice(0, 3_900),
        options: ["Yes", "No"], recommendation: "Yes if this is the site you asked for; No deletes the staged files.",
        refs: { roomId: input.roomId, paneId: input.paneId, operatorReadsFirst: true }, action: { type: "PUBLIC_SITE", siteId: site.id } })
        .catch(async (error: unknown) => { await repository.update(site.id, { status: "DELETED" }, ["PENDING"]); await rm(dir, { recursive: true, force: true }); throw error; });
      return view((await repository.update(site.id, { decisionId: decision.id }, ["PENDING"])) ?? site);
    },

    /** The operator's yes (the PUBLIC_SITE decision action): one rename makes the whole site live. */
    async approve(owner: string, id: string): Promise<string> {
      const site = await ownSite(owner, id);
      if (site.status !== "PENDING") throw new PublicSiteError(409, "PUBLIC_SITE_NOT_PENDING", `This site is ${site.status.toLowerCase()}.`);
      if (Date.parse(site.expiresAt) <= now().getTime()) throw new PublicSiteError(409, "PUBLIC_SITE_EXPIRED", "This site expired before it was approved.");
      await rename(stagingDir(site.id), liveDir(site.slug));
      const live = await repository.update(site.id, { status: "LIVE", publishedAt: now().toISOString() }, ["PENDING"]);
      if (!live) { await removeDir(liveDir(site.slug)); throw new PublicSiteError(409, "PUBLIC_SITE_NOT_PENDING", "The site changed meanwhile."); }
      return `Published at ${publicSiteUrl(site.slug)} until ${site.expiresAt.slice(0, 10)}.`;
    },

    /** Take down: 410 at once, files removed; a pending site's staged files go the same way. */
    async takeDown(owner: string, id: string) {
      const site = await ownSite(owner, id);
      const gone = await repository.update(site.id, { status: "DELETED" }, ["PENDING", "LIVE"]);
      if (!gone) return view(site);
      await removeDir(site.status === "LIVE" ? liveDir(site.slug) : stagingDir(site.id));
      return view(gone);
    },

    async extend(owner: string, id: string, days = PUBLIC_SITE_DEFAULT_DAYS) {
      const site = await ownSite(owner, id);
      const from = Math.max(now().getTime(), Date.parse(site.expiresAt));
      const next = await repository.update(site.id, { expiresAt: new Date(from + days * DAY_MS).toISOString() }, ["PENDING", "LIVE"]);
      if (!next) throw new PublicSiteError(409, "PUBLIC_SITE_GONE", `This site is ${site.status.toLowerCase()}; publish it again instead.`);
      return view(next);
    },

    /** Retention: past expires_at a site becomes EXPIRED and its files go; a declined or cancelled ask drops its staged files. */
    async sweep() {
      const result = { expired: 0, declined: 0 };
      for (const site of await repository.open()) {
        const dir = site.status === "LIVE" ? liveDir(site.slug) : stagingDir(site.id);
        if (Date.parse(site.expiresAt) <= now().getTime()) {
          if (await repository.update(site.id, { status: "EXPIRED" }, [site.status])) { await removeDir(dir); result.expired += 1; }
          continue;
        }
        const decided = site.status === "PENDING" && site.decisionId ? await repository.decisionStatus(site.decisionId) : null;
        if ((decided === "DECLINED" || decided === "CANCELLED") && await repository.update(site.id, { status: "DELETED" }, ["PENDING"])) {
          await removeDir(dir);
          result.declined += 1;
        }
      }
      return result;
    }
  };
}
export type PublicSitesService = ReturnType<typeof createPublicSitesService>;

/** The install's sites: <var>/public-sites next to the artifacts; the operator's yes is asked through Nous once it runs. */
export function createPublicSites(config: { databaseUrl?: string | null; browserEvidenceArtifactRoot: string }, nous: { current: { service: { ask(input: NewNousDecision): Promise<NousDecision> } } | null }) {
  const root = path.join(path.dirname(config.browserEvidenceArtifactRoot), "public-sites");
  const repository = config.databaseUrl ? new PostgresPublicSitesRepository(config.databaseUrl) : new InMemoryPublicSitesRepository();
  return { root, service: createPublicSitesService({ repository, root,
    ask: (input) => nous.current ? nous.current.service.ask(input) : Promise.reject(new PublicSiteError(503, "NOUS_UNAVAILABLE", "Nous is not running, so nobody can approve the site; try again later.")) }) };
}
export type PublicSites = ReturnType<typeof createPublicSites>;
