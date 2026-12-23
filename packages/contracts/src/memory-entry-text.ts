/**
 * What a canonical entry says, without the header `memory.save` writes around it (heading, Source, created_at, Tags, list markers).
 * An entry without that header (older, hand-written) keeps its text; only its heading goes, which is the entry's title.
 */
export function memoryEntryText(body: string): { text: string; tags: string[] } {
  const lines = body.split("\n");
  let at = lines[0]!.startsWith("## ") ? 1 : 0;
  let tags: string[] = [];
  let saved = false;
  for (; at < lines.length; at++) {
    const line = lines[at]!;
    if (line.startsWith("- Source: ") || line.startsWith("- created_at=")) saved = true;
    else if (saved && line.startsWith("- Tags: ")) tags = line.slice(8).split(",").map((tag) => tag.trim()).filter(Boolean);
    else if (line.trim()) break;
  }
  const rest = lines.slice(at);
  if (saved) rest.forEach((line, index) => { rest[index] = index === 0 ? line.replace(/^- /, "") : line.replace(/^ {2}/, ""); });
  return { text: rest.join("\n").trim(), tags };
}

/** How the canonical memory file writes a saved entry's title and Source line; the search and the graph leave both out. */
export const MEMORY_TITLE = "Space canonical memory: ";
export const MEMORY_SOURCE = "Source: Space API memory.save";
