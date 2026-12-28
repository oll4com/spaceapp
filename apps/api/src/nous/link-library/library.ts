import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { NousLink, NousLinkMessage, NousLinkView, nousLinkMaterialSchema, nousLinkMessageSchema, nousLinkSaveSchema } from "@space/contracts";
import type { NousLinkLibraryRepository, NousLinkPatch, NousLinkRow } from "@space/db";
import { SpaceConflictError, SpaceNotFoundError } from "@space/runtime";
import { GatewayNoRoomError } from "../../gateway-fallback.js";
import { analyseLink, discussLink, linkSourceText, readScreenshot, type LinkChat, type LinkForModel } from "./model.js";
import { linkIdentity, type LinkRead } from "./source.js";

// Nous app «Σύνδεσμοι» (docs/agents/nous-link-library.md): saving answers at once; reading, analysis and answers run after it, from the row.
/** Longer than the longest work (captions 1 min, a watched video 5, the model 3; each has its own timeout): only a worker that died leaves a row to be taken again. */
const LEASE_MS = 15 * 60_000;
/** The model had no room or answered nothing usable: asked again after 1, 2, 4 and 8 minutes, then the user is told. */
const ATTEMPTS = 5;
/** Technical: rows worked on at once, so a long video never holds up a discussion. */
const WORKERS = 4;

export interface NousLinkLibraryDeps {
  repository: NousLinkLibraryRepository;
  read(url: string): Promise<LinkRead>;
  /** An uploaded file of the owner's: a document's text or an image's bytes. */
  material(owner: string, attachmentId: string): Promise<{ text: string } | { mimeType: string; data: Buffer }>;
  chat: LinkChat;
  /** The owner's language by name (Greek, English). */
  language(owner: string): Promise<string>;
  ready(owner: string, link: NousLink): Promise<unknown>;
  warn(error: unknown, message: string): void;
  now?(): number;
}
export type NousLinkLibrary = ReturnType<typeof createNousLinkLibrary>;

const view = (row: NousLinkRow): NousLinkView => ({ id: row.id, url: row.url, platform: row.platform, title: row.title, note: row.note, notify: row.notify, status: row.status, error: row.error,
  summary: row.summary, createdAt: row.createdAt, updatedAt: row.updatedAt, points: row.points, messages: row.messages,
  read: row.source && row.sourceText ? { source: row.source, chars: row.sourceText.length, totalChars: row.sourceChars } : null });
const waits = (row: NousLinkRow) => row.messages.at(-1)?.role === "USER";
const forModel = (row: NousLinkRow): LinkForModel => ({ url: row.url, title: row.title, note: row.note, text: row.sourceText!, totalChars: row.sourceChars });

export function createNousLinkLibrary(deps: NousLinkLibraryDeps) {
  const { repository } = deps;
  const at = (ms = 0) => new Date((deps.now?.() ?? Date.now()) + ms).toISOString();
  const get = async (owner: string, id: string) => {
    const row = await repository.get(owner, id);
    if (!row) throw new SpaceNotFoundError(`Link ${id} was not found.`);
    return row;
  };
  const change = async (row: NousLinkRow, patch: NousLinkPatch) => {
    const saved = await repository.update(row, { ...patch, dueAt: at(), attempts: 0 });
    if (!saved) throw new SpaceConflictError("This link just changed. Open it again and retry.");
    kick();
    return view(saved);
  };

  async function analyse(row: NousLinkRow): Promise<void> {
    if (row.sourceText === null) {
      let found: LinkRead;
      if (row.materialId) {
        // A file deleted since has nothing to read: said at once, not retried as the model's failure.
        const file = await deps.material(row.ownerUserId, row.materialId).catch((error: unknown) => { if (error instanceof SpaceNotFoundError) return { text: "" }; throw error; });
        const text = "text" in file ? file.text : await readScreenshot(deps.chat, file);
        found = text?.trim() ? { source: "text" in file ? "USER_TEXT" : "USER_SCREENSHOT", title: null, text } : { error: "NO_TEXT" };
      } else found = await deps.read(row.url);
      if ("error" in found) return void await repository.update(row, { status: "NOT_ACCESSIBLE", error: found.error, title: row.title ?? found.title ?? null, materialId: null, dueAt: null });
      // Kept before the model is asked, so its retry never reads the source again.
      const kept = await repository.update(row, { ...linkSourceText(found.text), source: found.source, title: row.title ?? found.title });
      if (!kept) return;
      row = kept;
    }
    const analysis = await analyseLink(deps.chat, forModel(row), await deps.language(row.ownerUserId));
    // The user's own excerpt or screenshot is content whatever it looks like; a page with none (a sign-in wall) was not read.
    if (!analysis.readable && row.source !== "USER_TEXT" && row.source !== "USER_SCREENSHOT") {
      return void await repository.update(row, { status: "NOT_ACCESSIBLE", error: "NO_TEXT", source: null, sourceText: null, sourceChars: 0, materialId: null, dueAt: null });
    }
    const done = await repository.update(row, { status: "READY", error: null, title: row.title ?? analysis.title, summary: analysis.summary, points: analysis.points, materialId: null,
      dueAt: waits(row) ? at() : null, attempts: 0 });
    if (done?.notify) await deps.ready(row.ownerUserId, done).catch((error: unknown) => deps.warn(error, "Link notification failed."));
  }

  const reply = (row: NousLinkRow, message: Pick<NousLinkMessage, "content" | "failed">) =>
    repository.update(row, { messages: [...row.messages, { id: randomUUID(), role: "NOUS", ...message, createdAt: at() }], dueAt: null, attempts: 0 });

  async function work(row: NousLinkRow): Promise<void> {
    const discussing = row.status === "READY";
    try {
      if (!discussing) await analyse(row);
      else if (waits(row)) await reply(row, { content: await discussLink(deps.chat, forModel(row), row.messages, await deps.language(row.ownerUserId)) });
      else await repository.update(row, { dueAt: null });
    } catch (error) {
      deps.warn(error, "Link library work failed.");
      // A spent Codex pool is not the link's failure: the analysis or answer waits for the pool's next try and keeps its attempt.
      if (error instanceof GatewayNoRoomError && error.codexRestsUntil > Date.parse(at())) {
        await repository.update(row, { status: discussing ? "READY" : "PENDING", dueAt: new Date(error.codexRestsUntil).toISOString(), attempts: row.attempts - 1 });
      } else if (row.attempts < ATTEMPTS) await repository.update(row, { dueAt: at(2 ** (row.attempts - 1) * 60_000) });
      else if (discussing) await reply(row, { content: "", failed: true });
      else await repository.update(row, { status: "FAILED", error: "MODEL", dueAt: null });
    }
  }

  async function drain(): Promise<void> {
    for (;;) {
      const row = closing ? null : await repository.claim(at(), at(LEASE_MS));
      if (!row) return;
      working.add(row);
      await work(row).finally(() => working.delete(row));
    }
  }
  let closing = false;
  const working = new Set<NousLinkRow>();
  const running = new Set<Promise<void>>();
  function kick(): void {
    if (closing || running.size >= WORKERS) return;
    const run: Promise<void> = drain().catch((error: unknown) => deps.warn(error, "Link library sweep failed.")).finally(() => running.delete(run));
    running.add(run);
  }

  return {
    kick,
    /** Tests: every running worker's end. */
    async idle() { while (running.size) await Promise.all(running); },
    /** Takes no new work, and gives what does not end in `graceMs` to the next start at once, not after its lease nor as a failed attempt. */
    async close(graceMs: number) {
      closing = true;
      await Promise.race([Promise.all(running), new Promise((resolve) => setTimeout(resolve, graceMs).unref?.())]);
      await Promise.all([...working].map((row) => repository.update(row, { dueAt: at(), attempts: row.attempts - 1 })));
    },
    list: (owner: string) => repository.list(owner),
    view: async (owner: string, id: string) => view(await get(owner, id)),
    async save(owner: string, input: z.infer<typeof nousLinkSaveSchema>) {
      const { platform, key } = linkIdentity(input.url);
      const { row, created } = await repository.save({ ownerUserId: owner, url: input.url, linkKey: key, platform, note: input.note ?? null, notify: input.notify });
      if (created) kick();
      return { link: view(row), created };
    },
    /** With its text, analysis and discussion; a worker still on it finds no row to write. */
    async remove(owner: string, id: string) {
      if (!await repository.remove(owner, id)) throw new SpaceNotFoundError(`Link ${id} was not found.`);
      return { deleted: true as const };
    },
    async retry(owner: string, id: string) {
      const row = await get(owner, id);
      if (row.status !== "NOT_ACCESSIBLE" && row.status !== "FAILED") return view(row);
      return change(row, { status: "PENDING", error: null });
    },
    /** The user's own text of the link replaces what was read; its discussion stays. */
    async addMaterial(owner: string, id: string, input: z.infer<typeof nousLinkMaterialSchema>) {
      const row = await get(owner, id);
      if ("attachmentId" in input) await deps.material(owner, input.attachmentId);
      return change(row, { status: "PENDING", error: null, ...("text" in input ? { ...linkSourceText(input.text), source: "USER_TEXT", materialId: null }
        : { source: null, sourceText: null, sourceChars: 0, materialId: input.attachmentId }) });
    },
    async say(owner: string, id: string, input: z.infer<typeof nousLinkMessageSchema>) {
      const row = await get(owner, id);
      if (row.messages.some((message) => message.id === input.clientId)) return view(row);
      if (row.status !== "READY") throw new SpaceConflictError("This link has no analysis to discuss yet.");
      if (waits(row)) throw new SpaceConflictError("Nous is still answering your last message.");
      return change(row, { messages: [...row.messages, { id: input.clientId, role: "USER", content: input.content, createdAt: at() }] });
    }
  };
}
