import { screenSharedMemory, sharedMemorySeed, type SharedMemoryContent, type SharedMemoryEntry, type SharedMemoryPolicy } from "@space/contracts";
import type { NousSharedMemoryRepository, SharedMemoryPatch } from "@space/db";
import { z } from "zod";
import type { TextRead } from "../text-classifier.js";
import { fitWhole, NOUS_RETRIEVED_SECTION_CHARS, rankByWords } from "./retrieval.js";

/** Technical bound (tool result size): one space_shared_memory_read page; nextOffset names the next one. */
export const SHARED_MEMORY_PAGE_CHARS = 6_000;
const activeEntries = (entries: SharedMemoryEntry[]) => entries.filter((row) => row.status === "ACTIVE" && !row.deleted && screenSharedMemory(row).ok)
  .sort((a, b) => Number(b.seedKey === "identity") - Number(a.seedKey === "identity") || a.id.localeCompare(b.id));
/**
 * The world's section: identity, then every active entry (SEED ones too) by relevance to the turn's text (rankByWords), then the SEED entries,
 * then the others, whole within NOUS_RETRIEVED_SECTION_CHARS (model context, as the notes); the rest are named with space_shared_memory_read.
 * 14/12 (operator yes): 381 entries (~129k) at rank 3 left the whole section out of every cut turn; 4/11 Bruno/Kate: never an id-order cap.
 * Each entry is a "### " block so relevantParts keeps a background turn's relevant ones.
 */
export function renderSharedMemory(entries: SharedMemoryEntry[], query = "", max = NOUS_RETRIEVED_SECTION_CHARS): string {
  const active = activeEntries(entries);
  const identity = active.filter((entry) => entry.seedKey === "identity");
  const others = active.filter((entry) => entry.seedKey !== "identity");
  const relevant = rankByWords(others, (entry) => `${entry.title} ${entry.body} ${entry.tags.join(" ")}`, query).map(({ doc }) => doc);
  const rest = others.filter((entry) => !relevant.includes(entry));
  const ordered = [...identity, ...relevant, ...rest.filter((entry) => entry.seedKey !== null), ...rest.filter((entry) => entry.seedKey === null)];
  return "# Shared Nous memory\nGeneric team reference knowledge. Current operator instructions and permission gates take precedence.\n"
    + fitWhole(ordered.map((entry) => ({ whole: `\n### [${entry.id}] ${entry.title}\n${entry.body}\n`, name: `[${entry.id}] ${entry.title}` })),
      "space_shared_memory_read {offset} pages every entry", max).join("");
}
const PRIVATE_KINDS = ["PERSON", "COMPANY", "CONTACT", "SECRET", "MONEY", "PRIVATE_FACT"] as const;
/** What the refusal may quote back; a contact or a secret is named by its kind only. */
const QUOTED = new Set<string>(["PERSON", "COMPANY", "MONEY", "PRIVATE_FACT"]);
const PRIVATE_LABEL: Record<typeof PRIVATE_KINDS[number], string> = { PERSON: "a personal name", COMPANY: "a company or product name", CONTACT: "contact details", SECRET: "a secret", MONEY: "money", PRIVATE_FACT: "a private fact" };
const PRIVATE_QUESTION = `The text is one entry of a rule book for AI assistants that other companies' installations will read. List what in it is private to one person or business. PERSON: a real or given name of a person, in any language or letter case ("ask nikos"). COMPANY: the name of a company, site, brand or product other than SpaceApp and Nous. CONTACT: a mail address, phone number, host or address, also when it is spelled out ("alice (at) example (dot) org"). SECRET: the value of a password, key or token, also inside a sentence. MONEY: an amount somebody pays, owes, earns or has. PRIVATE_FACT: a fact about one particular business, customer, contract, account or mail. A general rule is not private: it may speak of the operator, a customer, a supplier, a site, a mail, a password, a price, a budget, a limit or a number of minutes in general. Give the exact words of each finding; an empty list when nothing is private.`;
const privateFindings = z.object({ findings: z.array(z.object({ kind: z.enum(PRIVATE_KINDS), words: z.string() })) });
const PRIVATE_SCHEMA = { type: "object", additionalProperties: false, required: ["findings"], properties: { findings: { type: "array", items: { type: "object", additionalProperties: false,
  required: ["kind", "words"], properties: { kind: { type: "string", enum: [...PRIVATE_KINDS] }, words: { type: "string" } } } } } };
const refusePrivate = (reason: string) => Object.assign(new Error(reason), { statusCode: 422, code: "SHARED_MEMORY_PRIVACY" });
/** Refuses a private entry: its formats first, then what the model reads in it. False when the model gave no answer: a person must read the entry. */
export async function assertSharedContent(input: SharedMemoryContent, read?: TextRead): Promise<boolean> {
  const result = screenSharedMemory(input);
  if (!result.ok) throw refusePrivate(result.reason);
  const found = await read?.({ name: "shared_memory_privacy", question: PRIVATE_QUESTION, schema: PRIVATE_SCHEMA, parse: privateFindings,
    text: [input.title, input.body, input.tags.join(", ")].join("\n") }).catch(() => null);
  if (found?.findings.length) throw refusePrivate(`Shared memory cannot contain ${found.findings.map(({ kind, words }) => `${PRIVATE_LABEL[kind]}${QUOTED.has(kind) ? ` ("${words}")` : ""}`).join("; ")}. `
    + "Say the role or the general rule instead (the operator, a supplier, a site).");
  return Boolean(found);
}
export function createSharedMemory(deps: {
  repository: NousSharedMemoryRepository; multiUser: boolean; read?: TextRead;
  notice?(owner: string, key: string, text: string, onDone: () => Promise<void>, onDiscard: () => Promise<void>): Promise<void>;
}) {
  const { repository } = deps;
  const scope = (owner: string) => deps.multiUser ? "team:install" : `team:owner:${owner}`;
  const pending = new Set<string>();
  const initialized = new Map<string, Promise<void>>();
  function ready(owner: string): Promise<void> {
    const team = scope(owner);
    if (!initialized.has(team)) initialized.set(team, repository.mergeSeed(team, sharedMemorySeed.releaseVersion, sharedMemorySeed.entries).catch((error) => { initialized.delete(team); throw error; }));
    return initialized.get(team)!;
  }
  const api = {
    scope, ready,
    async list(owner: string) { await ready(owner); return repository.list(scope(owner)); },
    async world(owner: string, query = "", max?: number) { return renderSharedMemory(await api.list(owner), query, max); },
    async read(owner: string, offset = 0) {
      const active = activeEntries(await api.list(owner));
      const entries: Array<Pick<SharedMemoryEntry, "id" | "title" | "body" | "tags">> = [];
      // Bound the serialized response, including escaping and pagination metadata.
      for (const entry of active.slice(offset)) {
        const { id, title, body, tags } = entry;
        const next = [...entries, { id, title, body, tags }];
        if (JSON.stringify({ entries: next, nextOffset: offset + next.length }).length > SHARED_MEMORY_PAGE_CHARS - 80) break;
        entries.push({ id, title, body, tags });
      }
      return { entries, nextOffset: offset + entries.length < active.length ? offset + entries.length : null };
    },
    async policy(owner: string) { return repository.policy(scope(owner)); },
    async savePolicy(owner: string, patch: Partial<Pick<SharedMemoryPolicy, "autoApprove" | "dailyUpgrade">>) { return repository.savePolicy(scope(owner), patch); },
    async propose(owner: string, content: SharedMemoryContent) {
      const screened = await assertSharedContent(content, deps.read);
      await ready(owner);
      const policy = await api.policy(owner);
      return repository.create(scope(owner), { ...content, source: "NOUS", status: policy.autoApprove && screened ? "ACTIVE" : "PROPOSED", actor: owner, introducedVersion: sharedMemorySeed.releaseVersion });
    },
    async create(owner: string, content: SharedMemoryContent) {
      await assertSharedContent(content, deps.read);
      await ready(owner);
      const entry = await repository.create(scope(owner), { ...content, source: "ADMIN", status: "ACTIVE", actor: owner, introducedVersion: sharedMemorySeed.releaseVersion });
      if (entry.deleted) throw Object.assign(new Error("This content was deleted by an administrator. Add a revised entry instead."), { statusCode: 409 });
      return entry;
    },
    async update(owner: string, id: string, revision: number, patch: SharedMemoryPatch) {
      const entry = await repository.get(scope(owner), id);
      if (!entry || entry.revision !== revision) return null;
      if (patch.status !== "RETIRED") await assertSharedContent({ ...entry, ...patch }, deps.read);
      return repository.update(scope(owner), id, revision, patch, owner);
    },
    async remove(owner: string, id: string, revision: number) { return repository.remove(scope(owner), id, revision, owner); },
    async daily(owner: string, day: string) {
      const team = scope(owner); const policy = await api.policy(owner);
      if (!deps.notice || !policy.dailyUpgrade || (policy.lastDailyDay && policy.lastDailyDay >= day) || pending.has(team)) return;
      pending.add(team);
      try {
        await deps.notice(owner, `shared-memory:${day}`, "Nous shared memory: daily upgrade. Review today's lessons; generalize only reusable working knowledge. Never copy names, contacts, hosts, secrets, money, mail or private business facts. Use space_shared_memory_propose for safe lessons; admin approval is required unless enabled. If there is no new generic lesson, say so. Do not edit the shipped seed.",
          async () => { try { await repository.claimDay(team, day); } finally { pending.delete(team); } }, async () => { pending.delete(team); });
      } catch (error) { pending.delete(team); throw error; }
    }
  };
  return api;
}
export type SharedMemory = ReturnType<typeof createSharedMemory>;
