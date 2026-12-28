import { redactMemoryText } from "@space/runtime";

/** Technical: one tool result is a chat message every later turn sends again. */
const BRIDGE_OUTPUT_CHARACTERS = 12_000;

/** The text whole, or cut to `maximum` with a last line that says so and how to read the rest. */
export function cutNoted(text: string, maximum = BRIDGE_OUTPUT_CHARACTERS): string {
  if (text.length <= maximum) return text;
  const note = `\n[Cut: ${text.length} characters, more than the ${maximum} that fit. Ask for one item, a smaller pageSize or the next page.]`;
  return text.slice(0, maximum - note.length) + note;
}

export const bridgeOutput = (lines: string[]): string => cutNoted(redactMemoryText(lines.join("\n")));
