import { artifactIdsIn, findFileMentions } from "@space/contracts";
import type { TextClassify } from "../text-classifier.js";

interface DecisionFilesArgs { title: string; body: string; recommendation: string; refs?: { files?: string[] | undefined } | undefined; action?: { type: string } | null | undefined }

const FILE_QUESTION = `The text is one ask an agent puts to the operator of its workspace, in English or Greek. The operator sees only this text: no file comes with it. APPROVE_DOCUMENT: it asks them to approve, review or sign off a document itself (a CV, letter, contract, draft, PDF, deck, mockup or changelog) that they would have to open to decide. SAYS_ATTACHED: it says anywhere, also in passing, that files are attached to it or are in Agent Files for the operator. OTHER: everything else, such as approving an action, payment, release, code change, plan or setting, a document named only as background, or a draft whose wording stands in the text.`;

/** What an ask that carries and names no file says about one; null also when it could not be read, so nothing is held. */
export async function fileAskedFor(text: string, files: readonly unknown[], classify?: TextClassify): Promise<"APPROVE_DOCUMENT" | "SAYS_ATTACHED" | null> {
  if (files.length || findFileMentions(text).length) return null;
  const read = await classify?.({ question: FILE_QUESTION, kinds: ["APPROVE_DOCUMENT", "SAYS_ATTACHED", "OTHER"], text }).catch(() => null);
  return read && read.kind !== "OTHER" && read.confidence >= 0.8 ? read.kind : null;
}

export const DOCUMENT_MISSING = "It asks the operator to approve or review a document but carries no file, so they cannot read what they approve (operator nous_msg:9e8947ef). "
  + "Attach each file as artifact:<id> (space_files_list artifacts; a workspace path is filed into Agent Files for you), then ask again.";

/** Why an ask to approve or review a document is refused (it names no file and carries none), or null. */
export async function approvalWithoutFile(text: string, files: readonly unknown[] = [], classify?: TextClassify): Promise<string | null> {
  return await fileAskedFor(text, files, classify) === "APPROVE_DOCUMENT" ? DOCUMENT_MISSING : null;
}

/**
 * The files a decision's card opens. Operator nous_msg:9e8947ef (4/12 14:20 WIB, the CV v9 card with no CV): every file its words name joins refs.files
 * (which holds 10, the nous.ts schema), and an ask to approve a document carries one; a copilot review or a mail send shows its own text. A decision
 * saying files are in Agent Files or attached carries them (2026-11-28 REVIEW; a pane text sends none: Andy 1/12 04:10 WIB).
 */
export async function decisionWithFiles<T extends DecisionFilesArgs>(args: T, classify?: TextClassify): Promise<T | { refused: string; result: string }> {
  const text = `${args.title}\n${args.body}\n${args.recommendation}`;
  const mentioned = findFileMentions(text).map((mention) => mention.text).filter((ref) => !args.refs?.files?.includes(ref));
  const filed = mentioned.length ? { ...args, refs: { ...args.refs, files: [...args.refs?.files ?? [], ...mentioned].slice(0, 10) } } : args;
  const missing = args.action?.type === "PANE_TEXT" ? null : await fileAskedFor(text, filed.refs?.files ?? [], classify);
  if (missing === "APPROVE_DOCUMENT" && args.action?.type !== "COPILOT" && args.action?.type !== "MAIL_SEND") return { refused: "Attach the document it asks about", result: `${DOCUMENT_MISSING} Nothing asked.` };
  if (missing === "SAYS_ATTACHED") return { refused: "Attach the files it names",
    result: "The decision names files in Agent Files or attached but carries none: give refs.files with each one's artifact:<id> (space_files_list artifacts), so the card opens them. Nothing asked." };
  return filed;
}

/** Operator nous_msg:9e8947ef (4/12): the decision a maySend hold sends Nous to keeps the card item's files, given or named ("" with none). */
export function cardFilesNamed(item: { files?: string[] | undefined; options?: string[] | undefined }, words: string): string {
  const files = [...new Set([...item.files ?? [], ...artifactIdsIn(`${words} ${(item.options ?? []).join(" ")}`)])];
  return files.length ? `${JSON.stringify(files)} (this card's files) ` : "";
}
