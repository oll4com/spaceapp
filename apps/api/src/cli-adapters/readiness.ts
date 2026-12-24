// eslint-disable-next-line no-control-regex -- terminal escape sequences are what this strips
const codexControlAnsiPattern = /\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[PX^_][\s\S]*?\u001b\\|\[[0-?]*[ -/]*[@-~]|[@-Z\\-_])/g;

function codexStartupProgressIndex(output: string): number {
  const normalized = output.replace(codexControlAnsiPattern, "").toLowerCase();
  const progressIndex = Math.max(
    normalized.lastIndexOf("starting mcp servers"),
    normalized.lastIndexOf("reconnecting"),
    normalized.lastIndexOf("connecting")
  );
  // Kept on purpose (READINESS-001, Nous 2026-11-02): older Codex builds print this line (0.144.1 does), 0.165+ do not; unused it is harmless.
  for (const match of normalized.matchAll(/starting mcp servers\s*\((\d+)\/(\d+)\)/g)) {
    if (match.index !== undefined) {
      const current = Number.parseInt(match[1]!, 10);
      const total = Number.parseInt(match[2]!, 10);
      // A complete newer Codex header supersedes old startup progress.
      // Keep a pending progress marker in the current screen blocking input.
      if (current < total && match.index > normalized.lastIndexOf("openai codex")) {
        return Number.MAX_SAFE_INTEGER;
      }
    }
  }
  return progressIndex;
}

interface CodexModelState {
  status: string;
  headerEndIndex: number;
  normalizedOutput: string;
  latestHeaderIndex: number;
  /** Start of a footer status line ("gpt-6-astra medium · /dir"), Codex 0.162+. */
  footerIndex: number | null;
}

function latestCodexModelState(output: string): CodexModelState | null {
  const normalized = output.replace(codexControlAnsiPattern, "").toLowerCase();
  const latestHeaderIndex = normalized.lastIndexOf("openai codex");
  if (latestHeaderIndex < 0) return null;
  const latestScreen = normalized.slice(latestHeaderIndex);
  let state: CodexModelState | null = null;
  for (const match of latestScreen.matchAll(
    /\bmodel:\s*([a-z0-9][a-z0-9._:-]*)(?:\s+([a-z0-9][a-z0-9._:-]*))?(?:\s+[·•]\s*\S+)?(?:\s+\/(?:[ \t]*\r?\n[ \t]*)?model\b)?/g
  )) {
    if (!match[1] || match.index === undefined) continue;
    const isLoa = match[1] === "loading" || match[1].startsWith("loa");
    state = {
      status: isLoa ? "loading" : match[1],
      headerEndIndex: latestHeaderIndex + match.index + match[0].length,
      normalizedOutput: normalized,
      latestHeaderIndex,
      footerIndex: null
    };
  }
  if (!state) {
    for (const match of latestScreen.matchAll(
      /\b([a-z0-9][a-z0-9._:-]{2,})\s+([a-z0-9][a-z0-9._-]{0,79})\s*[·•]\s*\S+/g
    )) {
      if (!match[1] || match.index === undefined) continue;
      if (match[1] === "openai" || match[1] === "starting" || match[1] === "model") continue;
      state = {
        status: match[1],
        headerEndIndex: latestHeaderIndex + match.index + match[0].length,
        normalizedOutput: normalized,
        latestHeaderIndex,
        footerIndex: latestHeaderIndex + match.index
      };
    }
  }
  return state;
}

export function codexStartupBusy(output: string): boolean {
  const modelState = latestCodexModelState(output);
  const normalized = modelState?.normalizedOutput ?? output.replace(codexControlAnsiPattern, "").toLowerCase();
  return modelState?.status === "loading" || codexStartupProgressIndex(normalized) > normalized.lastIndexOf("›");
}

export function codexInputReady(output: string): boolean {
  const modelState = latestCodexModelState(output);
  if (!modelState) {
    const normalized = output.replace(codexControlAnsiPattern, "").toLowerCase();
    const promptIndex = normalized.lastIndexOf("›");
    return normalized.lastIndexOf("openai codex") < 0 &&
      promptIndex >= 0 &&
      promptIndex > codexStartupProgressIndex(normalized);
  }
  if (modelState.status === "loading") return false;
  const promptIndex = modelState.normalizedOutput.lastIndexOf("›");
  const progressIndex = codexStartupProgressIndex(modelState.normalizedOutput);
  if (promptIndex > modelState.headerEndIndex && promptIndex > progressIndex) return true;
  // Codex 0.162+ has no "model:" header line; it draws the loaded model in the
  // footer after the composer ("› Ask Codex…  gpt-6-astra medium · /dir"), so
  // the prompt precedes it. Accept that layout once the latest header's
  // composer is followed by its footer with no newer loading or startup state.
  const footerIndex = modelState.footerIndex;
  return footerIndex !== null &&
    promptIndex > modelState.latestHeaderIndex &&
    footerIndex > promptIndex &&
    footerIndex > progressIndex &&
    footerIndex > modelState.normalizedOutput.lastIndexOf("loading");
}

// What each terminal CLI shows once its composer owns input (seen in tmux on 2026-10-14). Text sent to a CLI
// that has just started arrives before that and is lost: Claude, Droid and Hermes dropped Space Control prompts.
const cliComposerReadyPatterns: Readonly<Record<string, RegExp>> = {
  // Claude 2.1.302 in a 42-column pane cuts its hints ("⏵⏵ bypass permissions on (shift+tab to"); the mode label stays.
  "cli:claude": /\? for shortcuts|shift\+tab to cycle|(?:⏵⏵|⏸) [a-z ]+ on\b/,
  "cli:qwen": /type your message/,
  "cli:cursor": /plan, search, build anything|run everything/,
  "cli:omp": /π >|⇧⇥ to change thinking/,
  "cli:droid": /\? for help/,
  "cli:hermes": /─ ready │|❯ try "/,
  "cli:grok": /│\s*❯/,
  // OpenCode (2.1.2, 2.2.5) draws `Ask anything… "<example>"` only on its home screen; a reopened session shows its prompt footer's
  // "ctrl+p commands" (panes 44+ columns wide). 7/11 Bruno/Kate: a reopened pane's scheduled task waited 45 s for the placeholder each tick.
  // OpenCode 2.6.7 can skip the blank cell with a cursor move, so the raw stream reads "ctrl+pcommands".
  "cli:opencode": /ask anything|ctrl\+p\s*commands/,
  // Qoder: composer.placeholder.message "  Type your message or @path/to/file", or the shell-mode placeholder (qodercli bundle).
  "cli:qoder": /type your message or @path\/to\/file|type your shell command/,
  // Captured in tmux on 2026-10-29 from the installed binaries (no prompt sent): Copilot 1.0.105's footer under its composer,
  // Reasonix 2.47.1's (DeepSeek) status line under its composer; each string appears once on the idle screen.
  // Copilot 1.0.129 names its mode before the hints, drops "? help" after a turn and cuts "/ commands" in a 48-column pane.
  "cli:copilot": /(?:interactive|plan|autopilot) · |\/ commands · /,
  "cli:deepseek": /· ready · shift\+tab/,
  // Muse 1.4.14 (tmux 2026-11-03, echo provider, --yolo as its wrapper runs it): the footer under its composer ends "· YOLO"; its login chooser has none.
  "cli:muse": /· yolo\b/,
  // Kimi Code 2.4.1 (tmux 2026-11-03, --yolo as its wrapper runs it): the composer box row; its folder-trust menu has none.
  "cli:kimi": /│ >/
};

/** Whether the runtime's composer is open in this output; null when Space knows no marker for the runtime. */
export function cliComposerReady(runtimeId: string, output: string): boolean | null {
  if (runtimeId === "cli:gemini") return geminiInputReady(output);
  const pattern = cliComposerReadyPatterns[runtimeId];
  if (!pattern) return null;
  const text = output.replace(codexControlAnsiPattern, "").toLowerCase();
  return pattern.test(text) && !(runtimeId === "cli:deepseek" && reasonixPanelOpen(text))
    // Kimi draws its composer, then the `--session` picker over it, which owns input until a composer row follows its hint.
    && !(runtimeId === "cli:kimi" && text.lastIndexOf("esc cancel") > text.lastIndexOf("│ >"));
}

// ADAPTER-001: Reasonix (2.47-2.56) keeps its "· ready ·" status line on screen under its setup panels (connection picker,
// "Enter credential"), which own input until a bare "❯" composer row is drawn after the panel's "· Esc cancel" footer.
function reasonixPanelOpen(text: string): boolean {
  const panel = text.lastIndexOf("· esc cancel");
  if (panel < 0) return false;
  let composer = -1;
  for (const row of text.matchAll(/(?:^|\n)[ \t]*❯[ \t]*(?=\r?\n|\r|$)/g)) composer = row.index;
  return composer < panel;
}

export function geminiInputReady(output: string): boolean {
  const text = output.replace(codexControlAnsiPattern, "").toLowerCase();
  const composer = text.lastIndexOf("? for shortcuts");
  // A PTY or an authentication spinner can echo input before the native TUI
  // owns it. The composer footer is emitted only after that handoff.
  return composer >= 0 && composer > Math.max(text.lastIndexOf("signing in"), text.lastIndexOf("not signed in"));
}

export function qwenAuthBootstrapReady(output: string): boolean {
  const normalized = output.replace(codexControlAnsiPattern, "").replaceAll("\r", "").toLowerCase();
  const promptIndex = normalized.lastIndexOf("type your message or @path/to/file");
  return promptIndex >= 0 && normalized.lastIndexOf("yolo mode") > promptIndex;
}

function codexControlRows(output: string): string[] {
  return output
    .replace(codexControlAnsiPattern, "")
    .replace(/\r(?!\n)/g, "\n")
    .split(/\r?\n/)
    // eslint-disable-next-line no-control-regex -- control characters are what this strips
    .map((row) => row.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\s+/g, " ").trimEnd())
    .filter((row) => row.trim().length > 0);
}

function rowContainsTarget(row: string, targetLabels: readonly string[]): boolean {
  return targetLabels.some((label) => {
    const escaped = escapeRegularExpression(label.trim());
    if (!escaped) return false;
    return new RegExp(`(?:^|[\\s›❯>])${escaped}(?=$|[\\s·•:;—–()…]|\\.{3})`, "i").test(row);
  });
}

export function codexControlMenuHasTarget(output: string, targetLabels: readonly string[]): boolean {
  return codexControlRows(output).some((row) => rowContainsTarget(row, targetLabels));
}

export function codexControlMenuHighlightsTarget(output: string, targetLabels: readonly string[]): boolean {
  const rows = codexControlRows(output);
  return targetLabels.some((label) => {
    const escaped = escapeRegularExpression(label.trim());
    if (!escaped) return false;
    const highlightedTargetPattern = new RegExp(
      `[›❯>]\\s+(?:\\d+\\s*[.)]\\s*)?${escaped}(?=$|[\\s·•:;—–()…]|\\.{3})`,
      "i"
    );
    // Responsive terminal repaints can join adjacent visual menu rows without a newline.
    return rows.some((row) => highlightedTargetPattern.test(row));
  });
}

export function codexControlWasRejected(output: string): boolean {
  return output.includes("Model selection is disabled") ||
    output.includes("Models are being updated") ||
    output.includes("Failed to save default model");
}

export function codexModelChangeConfirmed(output: string, modelId: string, reasoningEffort: string): boolean {
  const normalized = codexControlRows(output).join(" ").toLocaleLowerCase("en-US");
  return normalized.includes("model changed")
    && normalized.includes(`${modelId.toLocaleLowerCase("en-US")} ${reasoningEffort.toLocaleLowerCase("en-US")}`);
}

export function escapeRegularExpression(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
