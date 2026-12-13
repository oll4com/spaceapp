/**
 * A Codex conversation continued on another provider (Space Gateway ⇄ Azure OpenAI) carries content the first provider encrypted:
 * reasoning items and the `encrypted_content` parts of subagent `agent_message` items. The second rejects them (400
 * `invalid_encrypted_content`, or a 200 stream failing "Encrypted … content could not be decrypted or decoded"). The retry drops every
 * encrypted reasoning item and encrypted content part (null: none to drop), keeping the messages and tool calls.
 * shortcut: each request of such a conversation pays one rejected call before the retry; remember the conversation if that shows in latency.
 */
export function withoutEncryptedReasoning<T extends Record<string, unknown>>(body: T): T | null {
  if (!Array.isArray(body.input)) return null;
  let dropped = false;
  const input = body.input.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [item];
    const record = item as Record<string, unknown>;
    if (record.type === "reasoning" && record.encrypted_content) { dropped = true; return []; }
    if (!Array.isArray(record.content)) return [item];
    const content = record.content.filter((part: unknown) => !(part && typeof part === "object" && (part as Record<string, unknown>).type === "encrypted_content"));
    if (content.length === record.content.length) return [item];
    dropped = true;
    return content.length ? [{ ...record, content }] : [];
  });
  return dropped ? { ...body, input } : null;
}

export const isForeignReasoningError = (code: unknown, message?: unknown) => code === "invalid_encrypted_content" ||
  (typeof message === "string" && /encrypted\b.*\bcontent could not be (decrypted|verified)/i.test(message));
