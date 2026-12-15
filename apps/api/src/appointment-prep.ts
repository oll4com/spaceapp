import { agentLanguageOf, appointmentSections, fileMentionFolder, findFileMentions, ownerWorkingTimeZone, type Appointment, type AppointmentSectionKey } from "@space/contracts";
import { makeSpaceId, type SpaceStore } from "@space/runtime";
import { persistAgentFile } from "./cli-agent-files.js";

// Operator 10/12 (nous_msg:3388792f0a4844e5a096f381): every appointment holds a prep file from the moment it is created, written by Space from
// the appointment itself when its creator gives none (reference: nous/prep/20261210-outscale-prep.md, artifact:qt7gk7ezz77o).

export type AppointmentPrepSource = Pick<Appointment, "title" | "kind" | "format" | "timing" | "startsAt" | "endsAt" | "deadlineAt" | "timeZone" | "location" | "notes" | "sourceRef">;

/** Whether a named prep file is there, and a new one stored for an appointment: its Agent File id and name. */
export interface AppointmentPrep {
  has(artifactId: string): Promise<boolean>;
  create(owner: string, item: AppointmentPrepSource): Promise<{ id: string; name: string }>;
}

/** The notes with the PREP FILE line naming the stored file, last. */
export const notesWithPrepFile = (notes: string | null | undefined, file: { id: string; name: string }) => `${(notes ?? "").trimEnd()}\nPREP FILE: ${file.name} (${file.id})`.trimStart();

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
  const sections = appointmentSections(item.notes);
  const text = (key: AppointmentSectionKey) => sections.filter((section) => section.key === key).map((section) => section.text).filter(Boolean).join("\n");
  const block = (heading: string, body: string, optional = false) => (body || !optional ? [`## ${heading}`, "", body || w.none, ""] : []);
  // A path with its id beside it ("x.md (artifact:y)") is one brief.
  const briefs: string[] = [];
  const mentions = findFileMentions(item.notes ?? "");
  mentions.forEach((mention, index) => {
    const next = mentions[index + 1];
    if (mention.kind === "artifact" && mentions[index - 1]?.kind === "path" && /^\s*\($/.test((item.notes ?? "").slice(mentions[index - 1]!.end, mention.start))) return;
    const paired = mention.kind === "path" && next?.kind === "artifact" && /^\s*\($/.test((item.notes ?? "").slice(mention.end, next.start));
    briefs.push(`- ${mention.text}${paired ? ` (${next!.text})` : ""}`);
  });
  const when = [span(item, item.timeZone, locale), ...(ownerZone !== item.timeZone ? [span(item, ownerZone, locale)] : [])].join(" · ");
  return [
    `# ${w.title}: ${item.title}`, "",
    `**${w.when}:** ${when}${item.timing === "FLEXIBLE" && item.deadlineAt ? ` · ${w.until} ${clock(item.deadlineAt, item.timeZone, locale, true)}` : ""}`,
    `**${w.kind}:** ${[item.kind, item.format, item.timing].filter(Boolean).join(" · ")}`, "",
    ...block(w.what, text("what")),
    ...block(w.join, [item.location, text("join")].filter(Boolean).join("\n\n")),
    ...block(w.time, text("time"), true),
    ...block(w.topic, text("topic"), true),
    ...block(w.why, text("why")),
    ...block(w.prepare, text("prepare")),
    ...block(w.source, [text("source"), item.sourceRef ? `${w.record}: \`${item.sourceRef}\`` : ""].filter(Boolean).join("\n\n")),
    ...block(w.files, [...new Set(briefs)].join("\n"), true)
  ].join("\n").trimEnd() + "\n";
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
    async create(owner, item) {
      const room = (await deps.store.listRooms(owner)).filter((each) => each.kind === "WORKSPACE" && !each.archivedAt).sort((a, b) => a.order - b.order)[0];
      if (!room) throw new Error("the owner has no workspace room to keep its Agent File in");
      const settings = await Promise.resolve(deps.store.getUserSettings(owner)).catch(() => null);
      const name = fileName(item);
      const record = await persistAgentFile({ store: deps.store as SpaceStore, artifactRoot: deps.artifactRoot, roomId: room.id, paneId: null, cliSessionId: null,
        runtimeId: "space-appointments", originalFilename: name, declaredMimeType: "text/markdown", traceId: makeSpaceId("trace"), folder: fileMentionFolder(name, item.kind),
        buffer: Buffer.from(appointmentPrepMarkdown(item, ownerWorkingTimeZone(settings), agentLanguageOf(settings) === "el" ? "el" : "en"), "utf8") });
      deps.publish?.(record.event);
      return { id: record.artifact.id, name };
    }
  };
}
