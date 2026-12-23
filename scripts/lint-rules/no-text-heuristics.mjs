// space/no-text-heuristics (operator 2026-12-19, docs/agents/no-text-heuristics.md): Space decides from ids, enums, typed
// fields, codes and events, never from words found in text. Existing cases sit in eslint-suppressions.json, which only shrinks.

const TECH = new Set(["http", "https", "www", "com", "org", "net", "json", "html", "xml", "utf", "png", "jpg", "jpeg", "webp", "gif",
  "svg", "pdf", "mp4", "mov", "webm", "css", "tsx", "mjs", "cjs", "md"]);
const GREEK = /[\u0370-\u03ff\u1f00-\u1fff]/;
const STRING_SEARCH = new Set(["includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "search"]);
const REGEX_USE = new Set(["test", "exec", "match", "matchAll", "search", "replace", "replaceAll", "split"]);
const ERROR_TEXT = new Set(["message", "stderr"]);
/** The only formats `// format: <spec>` may name; a new one changes this locked file, so the operator approves it (docs/agents/locks.md). */
export const FORMAT_SPECS = new Set(["url", "mime", "git", "sqlstate", "id-prefix", "iso-date", "semver", "http-header", "mail-header",
  "file-path", "ansi-escape", "keyboard-layout", "test-runner-output", "secret-redaction", "sql-identifier", "cron", "base64", "hex", "html",
  "stack-trace", "source-code", "css"]);

/** True when a regex source matches natural-language words rather than a format (ids, paths, codes, URLs). */
export function isTextPattern(source) {
  if (GREEK.test(source)) return true;
  const plain = source
    .replace(/\\[/.:_=@#-]/g, (escaped) => escaped[1])
    .replace(/\\[pPu]\{[^}]*\}|\\u[0-9a-fA-F]{4}|\\x[0-9a-fA-F]{2}|\\c[A-Z]|\\[a-zA-Z]/g, " ")
    .replace(/\[(?:\\.|[^\]\\])*\]/g, " ")
    .replace(/\(\?(?:<[A-Za-z]\w*>|<?[=!]|:)/g, "(")
    .replace(/\{\d+(?:,\d*)?\}/g, " ");
  for (const match of plain.matchAll(/[A-Za-z]{3,}/g)) {
    const word = match[0], before = plain[match.index - 1] ?? "", after = plain[match.index + word.length] ?? "";
    if (TECH.has(word.toLowerCase()) || word === word.toUpperCase()) continue;
    // ids, paths, file names and key=value: pane:, refresh_token=, apps/worker, x.js
    if (/[:_=@#/.-]/.test(before) || /[:_=@#/.-]/.test(after) || /\d/.test(before) || /\d/.test(after)) continue;
    return true;
  }
  return false;
}

/** True when a string searched for is a phrase (two words) or Greek, not a code or an id. */
export function isTextPhrase(value) {
  return GREEK.test(value) || /[A-Za-z]{2,}[ ,;'’][ ]?[A-Za-z]{2,}/.test(value);
}

const errorText = (node) => node?.type === "MemberExpression" && !node.computed && ERROR_TEXT.has(node.property.name);
const stringOf = (node) => node?.type === "Literal" && typeof node.value === "string" ? node.value
  : node?.type === "TemplateLiteral" && node.expressions.length === 0 ? node.quasis[0].value.cooked : null;

export default {
  meta: {
    type: "problem",
    docs: { description: "Space decides from ids, enums, typed fields, codes and events, never from words in text" },
    messages: {
      pattern: "Text heuristic: this regex matches words, not a format. Decide from ids, enums, typed fields, codes or events (docs/agents/no-text-heuristics.md). A real format takes `// format: <spec>` on the line above.",
      phrase: "Text heuristic: searching text for a phrase. Decide from ids, enums, typed fields, codes or events (docs/agents/no-text-heuristics.md).",
      errorText: "Text heuristic: reading an error's message. Use its code (our code, SQLSTATE, HTTP status, errno), never its text (docs/agents/no-text-heuristics.md)."
    },
    schema: []
  },
  create(context) {
    const formatLines = new Set();
    for (const comment of context.sourceCode.getAllComments()) {
      const spec = /^\s*format:\s*([a-z0-9-]+)/.exec(comment.value)?.[1];
      if (spec && FORMAT_SPECS.has(spec)) formatLines.add(comment.loc.end.line);
    }
    const exempt = (node) => formatLines.has(node.loc.start.line) || formatLines.has(node.loc.start.line - 1);
    const report = (node, messageId) => { if (!exempt(node)) context.report({ node, messageId }); };
    const regexFrom = (node) => {
      if (node.type === "Literal" && node.regex) return node.regex.pattern;
      if ((node.type === "NewExpression" || node.type === "CallExpression") && node.callee.type === "Identifier" && node.callee.name === "RegExp") return stringOf(node.arguments[0]);
      return null;
    };
    return {
      Literal(node) { if (node.regex && isTextPattern(node.regex.pattern)) report(node, "pattern"); },
      "NewExpression, CallExpression"(node) {
        const source = regexFrom(node);
        if (source !== null && isTextPattern(source)) return report(node, "pattern");
        if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression" || node.callee.computed) return;
        const method = node.callee.property.name, target = node.callee.object, arg = node.arguments[0];
        if ((STRING_SEARCH.has(method) || REGEX_USE.has(method)) && errorText(target)) return report(node, "errorText");
        if (REGEX_USE.has(method) && (regexFrom(target) !== null) && errorText(arg)) return report(node, "errorText");
        if (STRING_SEARCH.has(method)) { const phrase = stringOf(arg); if (phrase !== null && isTextPhrase(phrase)) report(node, "phrase"); }
      }
    };
  }
};
