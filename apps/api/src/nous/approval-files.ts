import { approvalWithoutFile, artifactIdsIn, findFileMentions } from "@space/contracts";

interface DecisionFilesArgs { title: string; body: string; recommendation: string; refs?: { files?: string[] | undefined } | undefined; action?: { type: string } | null | undefined }

/**
 * The files a decision's card opens. Operator nous_msg:9e8947ef (4/12 14:20 BKK, the CV v9 card with no CV): every file its words name joins refs.files
 * (which holds 10, the nous.ts schema), and an ask to approve a document carries one; a copilot review or a mail send shows its own text. A decision
 * saying files are in Agent Files or attached carries them (2026-11-28 REVIEW; a pane text sends none: Andy 1/12 04:10 BKK).
 */
export function decisionWithFiles<T extends DecisionFilesArgs>(args: T): T | { refused: string; result: string } {
  const text = `${args.title}\n${args.body}\n${args.recommendation}`;
  const mentioned = findFileMentions(text).map((mention) => mention.text).filter((ref) => !args.refs?.files?.includes(ref));
  const filed = mentioned.length ? { ...args, refs: { ...args.refs, files: [...args.refs?.files ?? [], ...mentioned].slice(0, 10) } } : args;
  const unread = args.action?.type === "COPILOT" || args.action?.type === "MAIL_SEND" ? null : approvalWithoutFile(text, filed.refs?.files);
  if (unread) return { refused: "Attach the document it asks about", result: `${unread} Nothing asked.` };
  if (!filed.refs?.files?.length && args.action?.type !== "PANE_TEXT" && /\bagent files\b|\battach(?:ed|ments?)\b/i.test(text) && !artifactIdsIn(text).length) return { refused: "Attach the files it names",
    result: "The decision names files in Agent Files or attached but carries none: give refs.files with each one's artifact:<id> (space_files_list artifacts), so the card opens them. Nothing asked." };
  return filed;
}

/** Operator nous_msg:9e8947ef (4/12): the decision a maySend hold sends Nous to keeps the card item's files, given or named ("" with none). */
export function cardFilesNamed(item: { files?: string[] | undefined; options?: string[] | undefined }, words: string): string {
  const files = [...new Set([...item.files ?? [], ...artifactIdsIn(`${words} ${(item.options ?? []).join(" ")}`)])];
  return files.length ? `${JSON.stringify(files)} (this card's files) ` : "";
}
