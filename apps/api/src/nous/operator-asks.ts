type FolderStat = (path: string) => Promise<{ folder: boolean; entries?: Array<{ name: string; folder: boolean }> }>;
/**
 * space_ask_operator refs.files with each folder replaced by the files in it (RSI 11/12: 3 of 4 FAILED asks 4–9/12 named a drafts/ or
 * submissions/ folder, and naming its files in the error did not stop it). Above refs.files' 10 (nousDecisionRefsSchema) the refs stay
 * as given, so the reader's folder error lists the files to choose from.
 */
export async function folderFiles(refs: readonly string[], stat?: FolderStat): Promise<string[]> {
  if (!stat) return [...refs];
  const files = new Set<string>();
  for (const ref of refs) {
    // format: id-prefix
    const listing = /^(?:artifact|mailrev):/.test(ref) ? null : await stat(ref).catch(() => null);
    const inside = listing?.folder ? (listing.entries ?? []).filter((entry) => !entry.folder).map((entry) => `${ref.replace(/\/+$/, "")}/${entry.name}`) : [];
    for (const file of inside.length ? inside : [ref]) files.add(file);
  }
  return files.size <= 10 ? [...files] : [...refs];
}
