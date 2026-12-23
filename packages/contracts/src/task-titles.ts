/**
 * Shared display/context rules. This module never reads attachments, executes
 * commands or calls a provider. Apply at ingestion AND at display boundaries.
 */
export const generatedTaskTitleMaxCharacters = 52;
export const taskDescriptionMaxCharacters = 1_800;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function boundedTaskText(value: string, limit: number): string {
  const segments = Array.from(segmenter.segment(value));
  return segments.slice(0, limit).map((part) => part.segment).join("");
}

/** Keep meaningful prose while removing transport metadata and prompt wrappers. */
export function cleanTaskText(value: string): string {
  return value
    .slice(0, 50_000)
    // eslint-disable-next-line no-control-regex -- strips OSC escape sequences on purpose
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, " ")
    // eslint-disable-next-line no-control-regex -- strips ANSI CSI escape sequences on purpose
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, " ")
    // format: html
    .replace(/<(?:environment_context|system-reminder|INSTRUCTIONS|instructions|turn_aborted)\b[^>]*>[\s\S]*?<\/(?:environment_context|system-reminder|INSTRUCTIONS|instructions|turn_aborted)>/gi, " ")
    // Paste and handoff wrappers (<pasted_content id="…">): keep the pasted text, drop the tags.
    .replace(/<\/?pasted_content\b[^>]*>/gi, " ")
    // format: html
    .replace(/<image\b[^>]*>([\s\S]*?)<\/image>/gi, " ")
    // format: html
    .replace(/<image\b[^>]*>/gi, " ")
    .replace(/\[(?:image|file|attachment|εικόνα|εικονα|αρχείο|αρχειο|συνημμένο)\s*#?\s*\d+\]/giu, " ")
    .replace(/\b(?:Image|File|Attachment)\s*#\s*\d+\b/gi, " ")
    .replace(/(?:αρχείο|αρχειο|εικόνα|εικονα|συνημμένο)\s*#?\s*\d+/giu, " ")
    .replace(/(['"]?)(?:https?:\/\/[^\s<>]*\/)?(?:\/[^\s<>]*)?\/cli-uploads\/[^\s<>"']+\1/gi, " ")
    // format: file-path
    .replace(/\b(?:upload[_-][\w-]+|clipboard-image-\d+)\.[\w]+\b/gi, " ")
    // eslint-disable-next-line no-control-regex -- strips control characters on purpose
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Automatic titles never consist of filenames, paths or attachment labels. */
export function shortTaskTitle(value: string, fallback = ""): string {
  const clean = cleanTaskText(value)
    .replace(/^(?:title|suggested title|τίτλος)\s*[:：-]\s*/iu, "")
    .replace(/(?:^|\s)(?:[A-Za-z]:\\|[./~])[^\s]+/g, " ")
    // format: file-path
    .replace(/(?:^|\s)[^\s<>]+\.(?:png|jpe?g|gif|webp|svg|pdf|docx?|xlsx?|csv|txt|md|json|jsonl|tsx?|jsx?|py|ya?ml|toml|sql|log)(?=\s|$|[.,;:])/gi, " ")
    .replace(/^[\s"'\x60*#]+|[\s"'\x60*.!?;:,]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return fallback ? shortTaskTitle(fallback) : "";
  const words = clean.split(" ").slice(0, 6);
  const bounded = boundedTaskText(words.join(" "), generatedTaskTitleMaxCharacters);
  if (bounded.length < words.join(" ").length && bounded.includes(" ")) {
    return bounded.slice(0, bounded.lastIndexOf(" ")).trim();
  }
  return bounded;
}

export function taskRequestFingerprint(value: string): string {
  return cleanTaskText(value).normalize("NFKC").toLocaleLowerCase().replace(/[\p{P}\p{S}\s]+/gu, " ").trim();
}

/** A lone pasted login code, API key, token or hash is never a task description. */
export function looksLikeCredentialToken(value: string): boolean {
  const text = value.trim();
  if (text.length < 24 || !/^[A-Za-z0-9_\-#.=+/~:]+$/.test(text)) return false;
  if (/^[0-9a-f]{32,}$/i.test(text)) return true;
  return /[A-Z]/.test(text) && /[a-z]/.test(text) && /\d/.test(text);
}

/** Conservative local noise filter; uncertain substantive changes go to one summary call. */
export function isSubstantiveTaskRequest(value: string): boolean {
  if(/^\s*(?:#\s*AGENTS\.md instructions for\b|Another language model started to solve this problem and produced a summary\b)/i.test(value))return false;
  const text = cleanTaskText(value);
  if (looksLikeCredentialToken(text)) return false;
  const normalized = taskRequestFingerprint(text).normalize("NFD").replace(/\p{M}/gu, "");
  if (!normalized || /^(?:yes|no|ok|okay|thanks|thank you|continue|go ahead|proceed|resume|ναι|οχι|ενταξει|συνεχισε|συνεχεια|ευχαριστω|προχωρα|κανε το)(?:\s+(?:please|παρακαλω))?$/.test(normalized)) return false;
  // format: source-code
  if (/^(?:\/\w+|[$>]\s|(?:cd|ls|pwd|cat|rg|git|npm|pnpm|node|curl|sudo|systemctl)\s)/i.test(text)) return false;
  return normalized.length >= 8 && normalized.split(" ").length >= 2;
}

/**
 * True when a CLI-saved title merely repeats the start of a submitted request
 * (e.g. a legacy "first message" title or a truncated-prompt default). Such a
 * title is not a summary and must never become the task title.
 */
export function titleEchoesRequest(title: string, requests: readonly string[]): boolean {
  const normalized = taskRequestFingerprint(title.replace(/(?:\.\.\.|…)\s*$/u, ""));
  if (!normalized) return true;
  return requests.some((request) => {
    const fingerprint = taskRequestFingerprint(request);
    return Boolean(fingerprint) && (fingerprint.startsWith(normalized) || normalized.startsWith(fingerprint));
  });
}
