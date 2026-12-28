import type { NousTurnItem } from "./turn-items.js";

/**
 * Plan clipboard:CHtRG1NBudx_ 0.2: the least room a standing list keeps beside the world. 18/12 the lists were 4-38k characters beside ~75k of
 * world parts that never leave; a quarter of the budget splits only the 29-38k ones (3 of 30 STANDING turns) and still moves work when the world alone fills it.
 */
export const STANDING_MIN_SHARE = 0.25;

const firstLine = (item: NousTurnItem) => item.line.split("\n")[0]!;

/**
 * A standing list past its room splits at whole lines instead of being cut (18/12 15:31Z: 33,641 → 15,348 characters, 11 items unseen): the head
 * runs now, the rest is the next standing turn's list with the title and each section's heading again. Null when the list fits.
 */
export function splitStanding(text: string, items: readonly NousTurnItem[] | undefined, room: number):
  { head: string; headItems: NousTurnItem[]; rest: string; restItems: NousTurnItem[] } | null {
  if (text.length <= room) return null;
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.startsWith("## "));
  if (start < 0) return null;
  const title = lines.slice(0, start);
  const note = "… (the rest of this list comes in the next standing turn, right after this one)";
  const head = [...title];
  let size = head.join("\n").length + note.length + 1;
  let heading = "";
  let index = start;
  for (; index < lines.length; index++) {
    const line = lines[index]!;
    if (line.startsWith("## ")) heading = line;
    if (size + line.length + 1 > room && head.length > title.length + 1) break;
    head.push(line);
    size += line.length + 1;
  }
  const tail = lines.slice(index);
  if (!tail.some((line) => line.trim())) return null;
  const rest = [...title, ...(tail[0]!.startsWith("## ") || !heading ? [] : [`${heading} (continued)`]), ...tail].join("\n");
  const headText = [...head, note].join("\n");
  const restItems = (items ?? []).filter((item) => !headText.includes(firstLine(item)));
  return { head: headText, headItems: (items ?? []).filter((item) => !restItems.includes(item)), rest, restItems };
}
