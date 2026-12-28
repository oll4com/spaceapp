import { z } from "zod";
import { nousAttachmentIdSchema } from "./nous.js";

// Nous app «Σύνδεσμοι» (operator 23/12, spec clipboard:Xtg-cK7rqXPz): a saved link, its analysis and its own discussion with Nous.
export type NousLinkPlatform = "YOUTUBE" | "X" | "WEB";
/** FAILED: the model did not answer; what was read is kept for the retry, and the user's screenshot for 24 hours after its upload. */
export type NousLinkStatus = "PENDING" | "ANALYZING" | "READY" | "NOT_ACCESSIBLE" | "FAILED";
/** What was actually read. YOUTUBE_WATCHED: no captions, so a model watched the video and wrote them. */
export type NousLinkSource = "PAGE" | "YOUTUBE_CAPTIONS" | "YOUTUBE_WATCHED" | "X_POST" | "USER_TEXT" | "USER_SCREENSHOT";
export type NousLinkError = "REFUSED" | "UNREACHABLE" | "NO_TEXT" | "NOT_ALLOWED" | "MODEL";
/** `at`: the time in the video (m:ss), only when the source has times. */
export interface NousLinkPoint { text: string; at: string | null }
/** `failed`: Nous could not answer the message before it; its content is empty. */
export interface NousLinkMessage { id: string; role: "USER" | "NOUS"; content: string; failed?: true; createdAt: string }
export interface NousLink {
  id: string; url: string; platform: NousLinkPlatform; title: string | null; note: string | null; notify: boolean;
  status: NousLinkStatus; error: NousLinkError | null; summary: string | null; createdAt: string; updatedAt: string;
}
export interface NousLinkView extends NousLink {
  points: NousLinkPoint[];
  /** `chars` of the source's `totalChars` were read. */
  read: { source: NousLinkSource; chars: number; totalChars: number } | null;
  /** The last message waits for Nous when it is the user's. */
  messages: NousLinkMessage[];
}

/** Technical bound: the source text one model prompt carries; `read` says when a source was longer. */
export const NOUS_LINK_SOURCE_CHARS = 200_000;
export const nousLinkSaveSchema = z.object({
  url: z.string().trim().max(2_000).url().refine((value) => /^https?:\/\//i.test(value), "An http or https link is required"),
  note: z.string().trim().min(1).max(4_000).optional(), notify: z.boolean().default(false)
}).strict();
/** An excerpt or transcript as text, or an uploaded screenshot or document. */
export const nousLinkMaterialSchema = z.union([
  z.object({ text: z.string().trim().min(1).max(NOUS_LINK_SOURCE_CHARS) }).strict(), z.object({ attachmentId: nousAttachmentIdSchema }).strict()
]);
/** `clientId`: a retry of a message already stored answers with it, never a second one. */
export const nousLinkMessageSchema = z.object({ clientId: z.string().min(8).max(80), content: z.string().trim().min(1).max(8_000) }).strict();
