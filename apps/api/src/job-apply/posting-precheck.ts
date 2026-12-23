// Plan clipboard:p-C82oWsZkRi: a cheap model reads the posting before a full agent session takes it (20/12: 171 of 189 STARTED ended "not eligible").
import { createHash } from "node:crypto";
import { z } from "zod";
import { PromptTooLargeError } from "../claude-text-read.js";
import { htmlToText } from "../mail-html-text.js";
import { fetchPublicUrl } from "../public-url-fetch.js";
import type { TextRead } from "../text-classifier.js";

const verdictSchema = z.object({ reason: z.string().trim().min(1).max(3_900), verdict: z.enum(["ELIGIBLE", "NOT_ELIGIBLE", "UNCLEAR"]) }).strict();
export type PostingVerdict = z.infer<typeof verdictSchema>;
export type PostingPrecheck = (posting: { url: string; company: string; role: string }, candidate: { facts: unknown; cvText: string | null; rules: string[] }) => Promise<PostingVerdict | { verdict: "UNREAD"; reason: string }>;

// Technical bound: the worker's agent-review takes REVIEW_PROMPT_MAX_BYTES, about 65,000 of them the candidate; a posting's own text is far shorter.
const MAX_POSTING_CHARS = 30_000;

/** The page's JobPosting structured data alone when it has it (Ashby draws the page with scripts, LinkedIn adds other jobs around it), else the page's text. */
export function postingText(html: string): string {
  // format: mime
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    let data: unknown;
    try { data = JSON.parse(match[1]!); } catch { continue; }
    const nodes = [data].flat().flatMap((node) => (node as { "@graph"?: unknown[] } | null)?.["@graph"] ?? [node]) as Array<{ "@type"?: unknown; description?: unknown } | null>;
    const posting = nodes.find((node) => node?.description && [node["@type"]].flat().includes("JobPosting"));
    if (posting) return htmlToText(JSON.stringify(posting)).slice(0, MAX_POSTING_CHARS);
  }
  return htmlToText(html).slice(0, MAX_POSTING_CHARS);
}

/** One in ten NOT_ELIGIBLE postings still goes to the agent, so wrong refusals can be counted; by id, so a posting is always in or always out. */
export const isPrecheckSample = (applicationId: string) => createHash("sha256").update(applicationId).digest().readUInt32BE(0) % 10 === 0;

/** UNREAD, with what failed, when the page or the model could not be read: the agent then takes the posting. */
export function createPostingPrecheck(read: TextRead, fetchPage: typeof fetchPublicUrl = fetchPublicUrl): PostingPrecheck {
  return async (posting, candidate) => {
    const page = await fetchPage(posting.url, { timeoutMs: 10_000, headers: { accept: "text/html", "user-agent": "SpaceJobCopilot/2.0 (+http://127.0.0.1:4911)" } }).catch(() => null);
    if (!page?.ok) return { verdict: "UNREAD", reason: `the page ${page ? `answered ${page.status}` : "could not be reached"}` };
    return await read({
      name: "posting_eligibility", parse: verdictSchema,
      schema: { type: "object", additionalProperties: false, required: ["reason", "verdict"],
        properties: { reason: { type: "string" }, verdict: { type: "string", enum: ["ELIGIBLE", "NOT_ELIGIBLE", "UNCLEAR"] } } },
      // Operator 14/10: the CV leaves things out, so a skill absent from it alone refuses nothing; backtest 22/12: that wording and "written in German" refused postings rightly applied to.
      question: "A cheap first look at a job posting (the text) before an agent spends a full session on it. NOT_ELIGIBLE only when the posting itself makes one of these certain: "
        + "(1) it is a different profession, or its main programming language, framework or platform is one the candidate's rules say never to claim or to skip; "
        + "(2) it requires fluency in a language the candidate does not speak; "
        + "(3) it is closed to the candidate's citizenship, residence or work authorization, and offers no sponsorship or relocation. "
        + "Never because the CV does not mention something, because of the language the posting is written in, for one missing tool beside a main stack the candidate has (even when the candidate's rules name that tool), nor for nice-to-have skills, years, degree, seniority or salary: the agent weighs those. "
        + "UNCLEAR when the text is not the posting itself or you are in doubt; otherwise ELIGIBLE. "
        + "reason: one short English sentence naming the requirement and what the candidate lacks. "
        + `Candidate: ${JSON.stringify(candidate)}`,
      text: `${posting.role} at ${posting.company}\n\n${postingText(page.text)}`
    }).catch((error: unknown) => {
      if (error instanceof PromptTooLargeError) return { verdict: "UNREAD" as const, reason: `${error.message}; it holds the profile, CV, memories and posting` };
      throw error;
    }) ?? { verdict: "UNREAD", reason: "the model gave no usable answer" };
  };
}
