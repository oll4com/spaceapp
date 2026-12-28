import { z } from "zod";

export const sharedMemoryContentSchema = z.object({
  title: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(2_000),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).default([])
}).strict();
export type SharedMemoryContent = z.infer<typeof sharedMemoryContentSchema>;
export const sharedMemoryStatusSchema = z.enum(["PROPOSED", "ACTIVE", "RETIRED"]);
export const sharedMemoryEntrySchema = sharedMemoryContentSchema.extend({
  id: z.string().min(1), teamId: z.string().min(1), source: z.enum(["SEED", "NOUS", "ADMIN"]), status: sharedMemoryStatusSchema,
  introducedVersion: z.string(), seedKey: z.string().nullable(), seedHash: z.string().nullable(), adminModified: z.boolean(),
  createdBy: z.string(), updatedBy: z.string(), createdAt: z.string(), updatedAt: z.string(), revision: z.number().int().positive(), deleted: z.boolean()
});
export type SharedMemoryEntry = z.infer<typeof sharedMemoryEntrySchema>;
export const sharedMemoryPolicySchema = z.object({ autoApprove: z.boolean(), dailyUpgrade: z.boolean(), lastDailyDay: z.string().nullable() }).strict();
export type SharedMemoryPolicy = z.infer<typeof sharedMemoryPolicySchema>;
export const sharedMemorySeedEntrySchema = sharedMemoryContentSchema.extend({ key: z.string().regex(/^[a-z][a-z0-9-]{1,79}$/) }).strict();
export type SharedMemorySeedEntry = z.infer<typeof sharedMemorySeedEntrySchema>;
const releaseNumber = "(?:0|[1-9]\\d*)";
const releaseIdentifier = `(?:${releaseNumber}|\\d*[A-Za-z-][0-9A-Za-z-]*)`;
export const sharedMemoryReleaseVersionSchema = z.string().max(128).regex(new RegExp(`^${releaseNumber}\\.${releaseNumber}\\.${releaseNumber}(?:-${releaseIdentifier}(?:\\.${releaseIdentifier})*)?$`));
export const sharedMemorySeedSchema = z.object({ schemaVersion: z.literal(1), releaseVersion: sharedMemoryReleaseVersionSchema, reviewedAt: z.string().datetime(), entries: z.array(sharedMemorySeedEntrySchema).max(100) }).strict();

// The formats no shared entry may hold. What its words mean (a lower-case name, an amount, a private fact, a password in a sentence) is the
// model's typed answer when the entry is written (apps/api/src/nous/shared-memory.ts). A refusal quotes only names and money signs; contacts,
// hosts and secrets are named by place (field and word number), never echoed.
const genericCapitals = new Set(`I Nous Νους SpaceApp Greek Identity Working Rules Evidence Verify Read Before After When If Once Every Never Always Only Use Find Answer Report Work Give One Goals Ask A An The This That Keep Save Check Do Each No Shared Memory Task Tasks Admin ACTIVE PROPOSED RETIRED`.split(" "));
const screens: Array<[string, RegExp]> = [
  ["hidden characters", /[\p{Cf}\p{Cc}]/u],
  ["contact details", /@|\+?\d[\d\s().-]{6,}\d/],
  // format: url
  ["hosts or addresses", /https?:|www\.|\b(?:localhost|[a-z0-9-]+(?:\.[a-z0-9-]+)+)\b|\b[\da-f]{0,4}:[\da-f:]+:[\da-f:]+\b/i],
  // format: secret-redaction
  ["secrets", /\b(?:api[ _-]?key|password|passphrase|secret|token|cookie|authorization|bearer|private[ _-]?key)\b\s*[:=]|\b(?:sk|ghp|github_pat|xox[baprs])[-_][\w-]+|-----BEGIN|\b[A-Za-z0-9_+/=-]{32,}\b/i],
  ["money", /[$€£¥₹₽₿]/]
];
export function screenSharedMemory(input: SharedMemoryContent): { ok: true } | { ok: false; reason: string } {
  const parsed = sharedMemoryContentSchema.safeParse({ title: input.title, body: input.body, tags: input.tags });
  if (!parsed.success) return { ok: false, reason: "Invalid shared memory content." };
  const fields: Array<[string, string]> = [["title", parsed.data.title.normalize("NFKC")], ["body", parsed.data.body.normalize("NFKC")],
    ...parsed.data.tags.map((tag, i): [string, string] => [`tag ${i + 1}`, tag.normalize("NFKC")])];
  const text = fields.map(([, value]) => value).join("\n");
  // A match inside a word (the "@" of an address) names that word.
  const place = (field: string, value: string, index: number) => `${field} word ${(value.slice(0, value.slice(0, index).search(/[\p{L}\p{M}]*$/u)).match(/\p{L}[\p{L}\p{M}]*/gu) ?? []).length + 1}`;
  const spot = (index: number): [string, string, number] => {
    let start = 0;
    for (const [field, value] of fields) { if (index <= start + value.length) return [field, value, index - start]; start += value.length + 1; }
    return [...fields.at(-1)!, 0];
  };
  // 4/11 R64 (the 3/11 21:07 UTC proposal was refused "cannot contain contact details" with no place): every screen that trips says where,
  // in one refusal, so one retry passes. Newlines are allowed between sentences, other control characters are not.
  const tripped: string[] = [];
  for (const [reason, pattern] of screens) {
    const found = new Set<string>();
    for (const match of text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))) {
      if (reason === "hidden characters" && match[0] === "\n") continue;
      const [field, value, at] = spot(match.index + match[0].length - match[0].trimStart().length);
      found.add(reason === "hidden characters" ? `${place(field, value, at)} U+${match[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`
        : reason === "money" ? `${place(field, value, at)} "${match[0].trim()}"` : place(field, value, at));
    }
    if (found.size) tripped.push(`${reason} (${[...found].join(", ")})`);
  }
  // The refusal names every word that reads as a name, where it is and the word itself (4/11 REVIEW: 9 of 21 proposals refused, one word per retry;
  // the words are Nous's own, already in its call), so one retry passes.
  const hits: string[] = [];
  const nameAt = (field: string, value: string, index: number) => {
    const hit = `${place(field, value, index)} "${/\p{L}[\p{L}\p{M}]*/u.exec(value.slice(index))?.[0] ?? ""}"`;
    if (!hits.includes(hit)) hits.push(hit);
  };
  for (const [field, value] of fields) {
    for (const word of value.matchAll(/\p{L}[\p{L}\p{M}]*/gu)) if (/\p{Lu}/u.test(word[0]) && !genericCapitals.has(word[0])) nameAt(field, value, word.index!);
  }
  const named = hits.length ? `Use generic wording without personal or company names: ${hits.join(", ")} ${hits.length === 1 ? "reads as a name" : "read as names"}. A person, company, site or product: say its role instead (the operator, a supplier, a site); an ordinary word: write it in lower case (capitals are kept only for I, Nous, SpaceApp and a few sentence words).` : "";
  return tripped.length || named ? { ok: false, reason: [tripped.length ? `Shared memory cannot contain ${tripped.join("; ")}.` : "", named].filter(Boolean).join(" ") } : { ok: true };
}
