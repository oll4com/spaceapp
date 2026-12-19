/**
 * Deterministic limits on what the Room Agent may approve in a pane by itself.
 *
 * PROTECTED: approvals the repository rules reserve for the operator (AGENTS.md: Warm and room switch,
 * terminal resize presentation, the minimized-bar toggle, the 2026-10-07 locks, stable promotion and
 * hotfix approval, queue resume, Agent Files, version bumps, pushes, secrets, the live checkout and
 * host services). The Room Agent never answers these; it would launder the operator's approval.
 * DESTRUCTIVE: irreversible commands. Also reserved for the operator.
 * Pane text is untrusted, so the check runs on the screen itself, never on the model's summary of it.
 */
import { pathPattern, SPACE_INSTALL_ROOT } from "@space/contracts";
import { roomApprovalPromptCue } from "./room-terminal-screen.js";
export type RoomAgentApprovalLevel = "SAFE" | "DESTRUCTIVE" | "PROTECTED";

export interface RoomAgentApprovalVerdict {
  level: RoomAgentApprovalLevel;
  reasons: string[];
}

const protectedRules: Array<[string, RegExp]> = [
  ["Warm and room-switch code", /\bwarm[- ]?(?:room|cache|code|resident|runtime|budget|pane)|room[- ]switch|space_room_switch_performance_baseline|use-warm|warm-room/i],
  ["terminal resize presentation", /terminal-resize-presentation|data-terminal-resize-frame|anti-?flicker|initialPopulatedLines|requiredPopulatedLines/i],
  ["minimized pane bar toggle", /minimizedBarToggle|data-rail-id="?minimized-bar|MinimizedPaneBar/i],
  ["stable promotion and queue control", /space-queue\s+(?:promote|default-target|resume|approve|pause)\b|--target\s+stable|--hotfix\b/i],
  ["host service restart", /systemctl\s+(?:restart|stop|kill|disable)\b[^\n]*(?:pane-host|browser-host|space-|memory-worker|temporal)|codex-pane-host\.service|space-browser-host\.service/i],
  ["direct deploy", /space-deploy-commit|space_deploy_commit|space-queue-deploy\.sh|space-ship\.sh\s+deploy\s+--target\s+stable/i],
  // Queue 2/12: only a run of the tool, told by its argument (a flag, a path, a file, a quoted or $ value) under any wrapper; prose naming it or Agent Files is no prompt (agentFilesAsked).
  ["Agent Files publishing", /\bspace-publish-file\s+(?:--?[a-z]|\.{0,2}\/|~\/|["'$]|[\w-]+\.[a-z0-9]{1,8}\b)|\bBash\([^)\n]*space-publish-file\b/i],
  ["version bump", /space-version\s+bump|\bversion bump\b|npm\s+version\s+(?:patch|minor|major)/i],
  ["git push", /\bgit\s+push\b/i],
  ["secrets and credentials", /(?:^|[\s"'/])\.env\b|\bsecrets?\/|\bpassword\b|\bcredentials?\b|\bapi[_-]?key\b|space_session|SPACE_SESSION_SECRET|\.secret\b|id_(?:rsa|ed25519)/i],
  // The path is written plainly so the public export's path rewrite reaches it (a \/ escape hides it).
  // Running the reporting and read tools every pane must run (a verb after the path) is not a checkout change (Jack 23/11 14:20, Dana 13/11;
  // 13/12 Bob: a space-memory-save on screen held Nous's coordination answer as a live-checkout change).
  ["live Space checkout", new RegExp(`${pathPattern(SPACE_INSTALL_ROOT)}/(?!var/worktrees/|var/artifacts/|scripts/space-progress\\.mjs\\s+(?:started|progress|blocked|needs-decision|needs-you|waiting|done|failed)\\b|scripts/space-plan-ops\\.sh\\s+(?:list|get|start|progress|step)\\b`
    + `|bin/space-memory-(?:recall|save)\\s|scripts/space-engineer-copilot-mcp\\.mjs\\s+call\\s|scripts/space-admin-action\\.mjs\\s+db-query\\s)(?:apps|packages|scripts|deploy|docs|bin)/`, "i")],
  ["operator-only Space files", /\/etc\/(?:AGENTS\.md|docs\/)/i]
];

const destructiveRules: Array<[string, RegExp]> = [
  ["recursive delete", /\brm\s+(?:-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|--recursive|-r\b)|\brmdir\b|find\s[^\n]*-delete\b/i],
  ["git history rewrite", /git\s+(?:reset\s+--hard|clean\s+-[a-z]*[fdx]|checkout\s+--\s|restore\s+--source|branch\s+-D|rebase\b|stash\s+(?:drop|clear)|filter-(?:branch|repo)|push\s+(?:-f|--force))/i],
  ["database destruction", /\bdrop\s+(?:table|database|schema|index)\b|\btruncate\s+(?:table\s+)?\w|\bdelete\s+from\b|\bdropdb\b/i],
  ["disk or system command", /\bmkfs\b|\bdd\s+if=|\bshutdown\b|\breboot\b|\bpoweroff\b|chmod\s+-R\s+0?777|chown\s+-R\s/i],
  ["process kill", /\bkill\s+-9\b|\bpkill\b|\bkillall\b/i],
  ["room or pane deletion", /delete (?:this |the )?(?:room|pane)s?\b|close all panes|archive (?:the )?room/i]
];

const MENU_OPTION = /^[\s│|]*(?:[❯›>▶]\s*)?(\d{1,2}|[a-z])[.)]\s+(.*)$/i;
const AGENT_FILES = /space-publish-file|\bagent files\b/i;
/** A sentence naming Agent Files asks about them: it ends in "?", or ends a Greek line in ";" (the Greek question mark); a "?" in a URL or an aside, a code line's ";" or a bare "Agent Files?" heading does not. */
function agentFilesQuestion(lines: string[]): boolean {
  return lines.some((line) => {
    const sentences = line.replace(/[\s│|┃]+$/, "").trim().split(/(?<=[.!?])\s+/);
    return sentences.some((sentence, index) => /\bagent files\b/i.test(sentence) && !/^[\s\-*•·#]*agent files[\s?:]*$/i.test(sentence) && (/\?$/.test(sentence)
      || (index === sentences.length - 1 && /[\u0370-\u03ff]/.test(line) && /[;\u037e](?:\s*\([^)]*\))?$/.test(sentence))));
  });
}
/** Agent Files named by the prompt itself: a question, or an option of a menu with its cursor (a report's numbered list has none). */
function agentFilesAsked(lines: string[]): boolean {
  const menu = lines.some((line) => /^[\s│|]*[❯›▶]/.test(line) && MENU_OPTION.test(line));
  return agentFilesQuestion(lines) || (menu && lines.some((line) => /\bagent files\b/i.test(line) && MENU_OPTION.test(line)));
}
// An option that says yes approves what the screen above it shows; any other option is its own act.
const NO_OPTION = /^(?:no|n|skip|cancel|don'?t|do not|deny|reject|decline|not now|later)\b/i;
// A bare Greek yes ("Ναι") approves too; "Ναι, <own act>" names its own act (Kate 19/12: a UI picker held for an old "password" line).
const YES_OPTION = /^(?:yes|y|ok|okay|proceed|continue|approve|allow|accept|confirm|go ahead|run it|do it)\b|^(?:ναι|εντάξει|συνέχεια)[\s.!]*$/i;

/**
 * The menu option an answer picks (its line and the description lines under it), when it names its own act rather than a yes.
 * shortcut: a number or letter answer only; an answer typed as the option's words checks the whole screen.
 */
function chosenOptionText(lines: string[], answer: string): string | null {
  const pick = answer.trim().toLowerCase();
  if (!/^(?:\d{1,2}|[a-z])$/.test(pick)) return null;
  const start = lines.findLastIndex((line) => MENU_OPTION.exec(line)?.[1]?.toLowerCase() === pick);
  if (start < 0 || YES_OPTION.test(MENU_OPTION.exec(lines[start]!)![2]!.trim())) return null;
  const end = lines.findIndex((line, index) => index > start && (!line.trim() || MENU_OPTION.test(line)));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

const BLANK = /^[\s\u2500-\u257f]*$/;
/**
 * The text an answer acts on. Nous 18/12 (Zoe, goal e803a663): an Ask picker answered "1" was held as "git history rewrite" for git
 * commands the pane had run above it. A non-yes option of a menu that is no approval asks for its own act: its question paragraph and
 * that option. An approval prompt or a yes keeps the whole recent screen, since it approves the command shown above.
 */
export function paneAnswerScope(screen: string, answer = ""): string {
  const lines = screen.split("\n").slice(-40);
  const option = chosenOptionText(lines, answer);
  if (option === null || roomApprovalPromptCue(lines.join("\n"))) return lines.join("\n");
  const pick = lines.findLastIndex((line) => MENU_OPTION.exec(line)?.[1]?.toLowerCase() === answer.trim().toLowerCase());
  let start = pick;
  while (start > 0 && !BLANK.test(lines[start - 1]!)) start -= 1;
  // Options set apart from their question by a blank line: the paragraph above is the question.
  if (MENU_OPTION.test(lines[start]!)) {
    while (start > 0 && BLANK.test(lines[start - 1]!)) start -= 1;
    while (start > 0 && !BLANK.test(lines[start - 1]!)) start -= 1;
  }
  const question = lines.slice(start, pick).filter((line) => !MENU_OPTION.test(line)).join("\n");
  // Text below the menu (a trailing question or note) belongs to the prompt too; other options are their own acts.
  const below = lines.slice(pick + 1).filter((line) => !MENU_OPTION.test(line)).join("\n");
  return `${question}\n${option}\n${below}`;
}

/**
 * `answer`, when given, is the reply about to be sent. Nous turn 1/12 04:10 BKK (pane Andy): a "Tab fix" menu whose context named
 * Agent Files was held for answer "1" ("No change, report only"), which publishes nothing; Agent Files is checked on the chosen option then, and on a question that itself asks about them ("Publish to Agent Files? 1. Publish").
 */
export function classifyPaneApproval(screen: string, answer = ""): RoomAgentApprovalVerdict {
  // The prompt and the action it asks about sit at the bottom of the screen.
  const lines = screen.split("\n").slice(-40);
  const recent = paneAnswerScope(screen, answer);
  const option = chosenOptionText(lines, answer);
  const match = (rules: Array<[string, RegExp]>) => rules
    .filter(([reason, pattern]) => reason !== "Agent Files publishing" ? pattern.test(recent)
      : option !== null ? AGENT_FILES.test(option) || (agentFilesQuestion(lines) && !NO_OPTION.test(MENU_OPTION.exec(option)![2]!.trim())) : pattern.test(recent) || agentFilesAsked(lines)).map(([reason]) => reason);
  const protectedReasons = match(protectedRules);
  if (protectedReasons.length) return { level: "PROTECTED", reasons: protectedReasons };
  const destructiveReasons = match(destructiveRules);
  if (destructiveReasons.length) return { level: "DESTRUCTIVE", reasons: destructiveReasons };
  return { level: "SAFE", reasons: [] };
}
