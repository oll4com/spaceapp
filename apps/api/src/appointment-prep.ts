import { agentLanguageOf, appointmentPrepFile, appointmentSections, fileMentionFolder, findFileMentions, ownerWorkingTimeZone, type Appointment, type AppointmentSectionKey } from "@space/contracts";
import { makeSpaceId, type SpaceStore } from "@space/runtime";
import { readFile } from "node:fs/promises";
import { localAgentFilePath, persistAgentFile } from "./cli-agent-files.js";

// Operator 10/12 (nous_msg:3388792f0a4844e5a096f381): every appointment holds a prep file from the moment it is created, written by Space from
// the appointment itself when its creator gives none (reference: nous/prep/20261210-outscale-prep.md, artifact:qt7gk7ezz77o).

export type AppointmentPrepSource = Pick<Appointment, "title" | "kind" | "format" | "timing" | "startsAt" | "endsAt" | "deadlineAt" | "timeZone" | "location" | "notes" | "sourceRef">;

/** Whether a named prep file is there, and a new one stored for an appointment: its Agent File id and name. */
export interface AppointmentPrep {
  has(artifactId: string): Promise<boolean>;
  /** `previous`: a file of the appointment no one can open any more (its room was deleted); its own text is filed again, else the template. */
  create(owner: string, item: AppointmentPrepSource, previous?: string | null): Promise<{ id: string; name: string }>;
}

// Operator 18/12 (nous_msg:6738e850): one PREP FILE line per appointment; the line is replaced, never appended below the old ones.
const PREP_LABELS: ReadonlySet<string> = new Set(["PREP FILE", "ΑΡΧΕΙΟ ΠΡΟΕΤΟΙΜΑΣΙΑΣ"]);
const isPrepLine = (line: string) => line.includes(":") && PREP_LABELS.has(line.split(":")[0]!.normalize("NFD").replace(/\p{M}/gu, "").trim().replace(/\s+/g, " ").toUpperCase());
/** The notes without any PREP FILE line. */
export const notesWithoutPrepFile = (notes: string | null | undefined) => (notes ?? "").split("\n").filter((line) => !isPrepLine(line)).join("\n").trimEnd();
/** The notes with `line` as their one PREP FILE line, last. */
export const notesWithPrepLine = (notes: string | null | undefined, line: string) => `${notesWithoutPrepFile(notes)}\n${line.trim()}`.trimStart();
/** The notes with the PREP FILE line naming the stored file as their only one, last. */
export const notesWithPrepFile = (notes: string | null | undefined, file: { id: string; name: string }) => notesWithPrepLine(notes, `PREP FILE: ${file.name} (${file.id})`);
/** The last PREP FILE line of the notes naming `id`, else a bare one. */
export const prepLineOf = (notes: string | null | undefined, id: string) => (notes ?? "").split("\n").filter((line) => isPrepLine(line) && line.includes(id)).at(-1) ?? `PREP FILE: ${id}`;

const WORDS = {
  en: { title: "Prep", when: "When", kind: "Kind", until: "until", what: "What it is", join: "How to join", time: "Time", topic: "Topic", why: "Why it matters",
    prepare: "What to prepare", source: "Source", record: "Record", files: "Briefs and files", none: "Not written in the appointment yet." },
  el: { title: "Προετοιμασία", when: "Πότε", kind: "Είδος", until: "έως", what: "Τι είναι", join: "Είσοδος", time: "Ώρα", topic: "Θέμα", why: "Γιατί αξίζει",
    prepare: "Τι χρειάζεσαι", source: "Πηγή", record: "Εγγραφή", files: "Briefs και αρχεία", none: "Δεν έχει γραφτεί ακόμα στο ραντεβού." }
} as const;

const clock = (iso: string, zone: string, locale: string, withDay: boolean) => new Intl.DateTimeFormat(locale, { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  ...(withDay ? { weekday: "short", day: "numeric", month: "short", year: "numeric" } : {}) }).format(new Date(iso));
const span = (item: AppointmentPrepSource, zone: string, locale: string) =>
  `${clock(item.startsAt, zone, locale, true)}${item.endsAt ? `–${clock(item.endsAt, zone, locale, false)}` : ""} (${zone})`;

/** The prep file's Markdown: what it is, how to join, the time in its zone and the owner's, why it matters, what to prepare, the source and every brief the notes name. */
export function appointmentPrepMarkdown(item: AppointmentPrepSource, ownerZone: string, language: "en" | "el"): string {
  const w = WORDS[language];
  const locale = language === "el" ? "el-GR" : "en-GB";
  // Its own earlier prep files are not briefs.
  const notes = notesWithoutPrepFile(item.notes);
  const sections = appointmentSections(notes);
  const text = (key: AppointmentSectionKey) => sections.filter((section) => section.key === key).map((section) => section.text).filter(Boolean).join("\n");
  const block = (heading: string, body: string, optional = false) => (body || !optional ? [`## ${heading}`, "", body || w.none, ""] : []);
  // A path with its id beside it ("x.md (artifact:y)") is one brief.
  const briefs: string[] = [];
  const mentions = findFileMentions(notes);
  mentions.forEach((mention, index) => {
    const next = mentions[index + 1];
    if (mention.kind === "artifact" && mentions[index - 1]?.kind === "path" && /^\s*\($/.test(notes.slice(mentions[index - 1]!.end, mention.start))) return;
    const paired = mention.kind === "path" && next?.kind === "artifact" && /^\s*\($/.test(notes.slice(mention.end, next.start));
    briefs.push(`- ${mention.text}${paired ? ` (${next!.text})` : ""}`);
  });
  const when = [span(item, item.timeZone, locale), ...(ownerZone !== item.timeZone ? [span(item, ownerZone, locale)] : [])].join(" · ");
  return [
    `# ${w.title}: ${item.title}`, "",
    `**${w.when}:** ${when}${item.timing === "FLEXIBLE" && item.deadlineAt ? ` · ${w.until} ${clock(item.deadlineAt, item.timeZone, locale, true)}` : ""}`,
    `**${w.kind}:** ${[item.kind, item.format, item.timing].filter(Boolean).join(" · ")}`, "",
    ...block(w.what, text("what")),
    ...block(w.join, [item.location, text("join"), text("account")].filter(Boolean).join("\n\n")),
    ...block(w.time, text("time"), true),
    ...block(w.topic, text("topic"), true),
    ...block(w.why, text("why")),
    ...block(w.prepare, text("prepare")),
    ...block(w.source, [text("source"), item.sourceRef ? `${w.record}: \`${item.sourceRef}\`` : ""].filter(Boolean).join("\n\n")),
    ...block(w.files, [...new Set(briefs)].join("\n"), true)
  ].join("\n").trimEnd() + "\n";
}

/** What the prep agent is asked (operator 18/12, nous_msg:6738e850; the target: nous/prep/20261218-huawei-cloud-prep.md and 20261218-scale-ai-prep.md). */
export function appointmentPrepRequest(item: Pick<Appointment, "id" | "title" | "startsAt" | "timeZone" | "sourceRef" | "notes">): string {
  const current = appointmentPrepFile(item.notes);
  return [`Write the full prep file for appointment ${item.id} "${item.title}" (${item.startsAt}, ${item.timeZone}); its current one${current ? ` (${current})` : ""} is Space's placeholder`,
    "or out of date. Read its source" + (item.sourceRef ? ` ${item.sourceRef}` : "") + " and every related mail thread, Space Memory on the company or program, and the role or",
    "program page on the web. Write it in the operator's language as Markdown, like nous/prep/20261218-huawei-cloud-prep.md: at a glance (what we want out of it,",
    "what not to agree to), how to join, the mail timeline (date, who, what), who they are and the role or program, a 30-minute agenda, questions for them,",
    "likely questions with suggested answers, risks. Add it with space_agent_files_add (folder Documents/Prep), then space_appointment_add {id, notes} with the",
    "same notes and one `PREP FILE: <name> (<its artifact id>)` line, changing nothing else."].join(" ");
}

const fileName = (item: AppointmentPrepSource) => {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: item.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(item.startsAt)).replace(/-/g, "");
  const slug = item.title.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 60).replace(/-$/, "");
  return `${day}-${slug || "appointment"}-prep.md`;
};

/** Prep files as Agent Files in the owner's first workspace room (Documents/Interviews for an interview, else Documents/Reports). */
export function appointmentPrepFiles(deps: { store: Pick<SpaceStore, "listRooms" | "getArtifact" | "getUserSettings">; artifactRoot: string; publish?(event: unknown): void }): AppointmentPrep {
  return {
    async has(artifactId) {
      const artifact = await Promise.resolve(deps.store.getArtifact(artifactId)).catch(() => null);
      // 14/12: a deleted room's files keep their row with no room, readable by no one (Nous failed 5 reads), so the appointment gets a new one.
      return Boolean(artifact && !artifact.deletedAt && artifact.roomId);
    },
    async create(owner, item, previous) {
      const room = (await deps.store.listRooms(owner)).filter((each) => each.kind === "WORKSPACE" && !each.archivedAt).sort((a, b) => a.order - b.order)[0];
      if (!room) throw new Error("the owner has no workspace room to keep its Agent File in");
      // 18/12: the operator's rooms come and go; a deleted room's prep file (a hand-written one too) keeps its text in the new room.
      const old = previous ? await Promise.resolve(deps.store.getArtifact(previous)).catch(() => null) : null;
      const kept = old && !old.deletedAt ? await readFile(localAgentFilePath(deps.artifactRoot, old)).catch(() => null) : null;
      const settings = await Promise.resolve(deps.store.getUserSettings(owner)).catch(() => null);
      const oldName = typeof old?.metadata?.originalFilename === "string" ? old.metadata.originalFilename : null;
      const name = (kept?.length && oldName) || fileName(item);
      const folder = (kept?.length && typeof old?.metadata?.folder === "string" && old.metadata.folder) || fileMentionFolder(name, item.kind);
      const record = await persistAgentFile({ store: deps.store as SpaceStore, artifactRoot: deps.artifactRoot, roomId: room.id, paneId: null, cliSessionId: null,
        runtimeId: "space-appointments", originalFilename: name, declaredMimeType: "text/markdown", traceId: makeSpaceId("trace"), folder,
        buffer: kept?.length ? kept : Buffer.from(appointmentPrepMarkdown(item, ownerWorkingTimeZone(settings), agentLanguageOf(settings) === "el" ? "el" : "en"), "utf8") });
      deps.publish?.(record.event);
      return { id: record.artifact.id, name };
    }
  };
}
