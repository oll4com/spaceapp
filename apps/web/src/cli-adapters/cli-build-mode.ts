import { linesAboveClaudeAgentPanel } from './claude-agent-panel.js';

export type ClaudeFooterModeLabel = 'accept edits' | 'plan mode' | 'bypass permissions' | 'auto mode' | 'manual mode';

// Claude Code opens its footer with the permission mode: "⏵⏵ bypass permissions on", "⏸ plan mode on".
// The "(shift+tab to cycle)" hint after it is dropped while background shells run ("· 3 shells").
export function claudeFooterModeLabel(line: string): ClaudeFooterModeLabel | null {
  const label = /^\s*(?:⏵⏵|⏸)\s*(accept edits|plan mode|bypass permissions|auto mode|manual mode) on\b/i.exec(line)?.[1];
  return label ? label.toLowerCase() as ClaudeFooterModeLabel : null;
}

// Claude's footer and prompt lines: its background agent panel is drawn below them.
export function claudeFooterLines(screen: string): string[] {
  return linesAboveClaudeAgentPanel(screen.split(/\r?\n/)).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

// Claude counts its running background work right after the mode: "⏵⏵ bypass permissions on · 1 shell · ↓ to manage".
const FOOTER_WORK_COUNT = /^(?:⏵⏵|⏸)[^·]*· \d+ \S/;

export function claudeFooterCountsBackgroundWork(screen: string): boolean {
  return claudeFooterLines(screen).slice(-4).some(line => FOOTER_WORK_COUNT.test(line));
}

const PLAN_MODE_HINT = /Plan mode \(shift ?\+ ?tab to (?:cycle|switch)\)/i;

// Read the current native control rail, never a historical assistant response.
export function cliBuildModeState(runtimeId: string, screen: string): 'plan' | 'build' | 'other' | null {
  const lines = screen.split(/\r?\n/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const footer = lines.slice(-6).join('\n');
  if (runtimeId === 'cli:opencode') {
    if (!/tab agents|ctrl\+p commands/i.test(footer)) return null;
    if (/^[┃│]\s+Plan\s/im.test(footer)) return 'plan';
    if (/^[┃│]\s+Build\s/im.test(footer)) return 'build';
    // Its Shift+Tab also passes through custom agents: "┃  Space-Free-Lite · Big Pickle OpenCode" (2.6.4).
    if (/^[┃│]\s+\S+ · /m.test(footer)) return 'other';
  }
  if (runtimeId === 'cli:codex') {
    if (PLAN_MODE_HINT.test(footer)) return 'plan';
    if (/^›\s*Ask Codex to do anything/im.test(footer) && /gpt-.*[·•]/i.test(footer)) return 'build';
  }
  if (runtimeId === 'cli:cursor') {
    if (/Plan \(shift\+tab to cycle\)/i.test(footer)) return 'plan';
    if (/Agent \(shift\+tab to cycle\)/i.test(footer)) return 'build';
    if (/(?:Ask|Debug) \(shift\+tab to cycle\)/i.test(footer)) return 'other';
    // Agent mode omits the cycle badge. Require its empty native composer and cwd.
    if (/^[→›>]\s*Plan, search, build anything\s*$/im.test(footer) && /^(?:\/|~\/|[a-z]:\\)\S*/im.test(footer)) return 'build';
  }
  if (runtimeId === 'cli:qwen') {
    // Its mode labels the rule under the composer: "──── YOLO mode (shift + tab to cycle) ──" (0.29.4).
    const rail = lines.slice(-4).findLast(line => /^─{2}.* ─+$/.test(line));
    if (rail) return PLAN_MODE_HINT.test(rail) ? 'plan' : 'build';
  }
  if (runtimeId === 'cli:gemini') {
    const rail = lines.findLast(line => /\? for shortcuts/.test(line) && /Gemini|Claude|GPT/i.test(line));
    if (rail) return /\bplan\s*·/i.test(rail) ? 'plan' : 'build';
    if (/^> Plan mode: .*(?:shift\+tab to cycle\)|\.\.\.)$/im.test(footer)) return 'plan';
    if (/^> (?:Accept.edits|Normal|Default|Ask|Auto|Bypass.*) mode: .*(?:shift\+tab to cycle\)|\.\.\.)$/im.test(footer)) return 'build';
  }
  if (runtimeId === 'cli:deepseek') {
    if (/Plan\s*·.*Shift\+Tab/i.test(footer)) return 'plan';
    if (/(?:Ask|Auto(?:\+Approve)?|YOLO|read[- ]only|workspace)\s*·.*Shift\+Tab/i.test(footer)) return 'build';
  }
  if (runtimeId === 'cli:copilot') {
    // 1.0.129: "← open sidebar · Interactive · Allow All · / commands"; a narrow pane or a draft drops the sidebar hint.
    if (/^(?:.*open sidebar\s*·\s*)?plan\s*·/im.test(footer)) return 'plan';
    if (/^(?:.*open sidebar\s*·\s*)?(?:interactive\s*·|\/ commands)/im.test(footer)) return 'build';
    if (/^(?:.*open sidebar\s*·\s*)?autopilot\s*·/im.test(footer)) return 'other';
  }
  if (runtimeId === 'cli:claude') {
    // Every permission mode outside Plan is Build. Space launches Claude in bypass permissions, so
    // cycling on to default mode would make it ask before every tool.
    const rail = claudeFooterLines(screen).slice(-6);
    const label = rail.map(claudeFooterModeLabel).findLast(Boolean);
    if (label) return label === 'plan mode' ? 'plan' : 'build';
    if (/plan mode on.*shift\+tab to cycle/i.test(rail.join('\n'))) return 'plan';
    if (/\? for shortcuts|shift\+tab to cycle/i.test(rail.join('\n'))) return 'build';
  }
  if (runtimeId === 'cli:kimi') {
    const rail = lines.findLast(line => /(?:Ask When Needed|Never Ask|Auto).*thinking:/i.test(line));
    if (rail) return /\bplan\b/i.test(rail) ? 'plan' : 'build';
  }
  if (runtimeId === 'cli:omp') {
    // Status rail: "π > ⟳ <model> > 🗺 Plan > 📁 /etc ▶─…"; absent in Build, and "🗺 Plan ⏸" once paused (19.1).
    const rail = lines.findLast(line => /^π\s*>/.test(line));
    const plan = rail && /🗺\s*Plan\b\s*(⏸)?/.exec(rail);
    if (rail) return plan ? (plan[1] ? 'other' : 'plan') : 'build';
  }
  if (runtimeId === 'cli:qoder') {
    // Mode rail: "YOLO Shift+Tab to Auto Mode | plan on".
    const rail = lines.findLast(line => /Shift\+Tab to /i.test(line));
    if (rail) return /\|\s*plan on\b/i.test(rail) ? 'plan' : 'build';
  }
  if (runtimeId === 'cli:droid') {
    // Spec mode titles the composer box "╭── Spec ──"; the autonomy rail is always visible (narrow panes clip it to "Auto…").
    const recent = lines.slice(-8);
    if (recent.some(line => /^╭─+\s*Spec\s*─/.test(line))) return 'plan';
    if (recent.some(line => /^Auto(?: \((?:Off|Low|Medium|High)\)(?:\s|$)|…)/.test(line))) return 'build';
  }
  if (runtimeId === 'cli:grok') {
    // Its composer box ends with the model and mode: "╰──── Grok 4.7 (high) · plan · always-approve ─╯" (1.0.116).
    const rail = lines.slice(-4).findLast(line => /^╰─.*─╯$/.test(line));
    if (rail) return /·\s*plan\b/i.test(rail) ? 'plan' : 'build';
  }
  return null;
}

export async function returnCliToBuildMode(runtimeId: string, target: {
  screen: () => string;
  isCurrent: () => boolean;
  write: (text: string) => boolean;
  submit: (text: string) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
}) {
  const current = () => { if (!target.isCurrent()) throw Error('CLI connection or room changed. Build mode cancelled.'); };
  current();
  if (runtimeId === 'cli:hermes') return; // /plan prepares a single task, not a persistent mode.
  let state = cliBuildModeState(runtimeId, target.screen());
  for (let poll = 0; !state && poll < 30; poll++) {
    await target.sleep(100);
    current();
    state = cliBuildModeState(runtimeId, target.screen());
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    current();
    if (state === 'build') return;
    if (!state) throw Error('The current CLI mode is not visible. Close native dialogs and try Build mode again.');
    const previousRail = target.screen().split(/\r?\n/).filter(line => /shift\+tab|open sidebar/i.test(line)).join('\n');
    // Space launches Qwen in YOLO; its Shift+Tab leaves Plan for "Ask permissions".
    if (runtimeId === 'cli:qwen') await target.submit('/approval-mode yolo');
    // Oh My Pi pauses Plan on the first /plan and leaves it on the second. Grok's /plan only turns Plan on.
    else if (runtimeId === 'cli:kimi' || runtimeId === 'cli:omp' || runtimeId === 'cli:qoder') {
      await target.submit(runtimeId === 'cli:kimi' ? '/plan off' : '/plan');
    }
    // Reasonix goes from Plan to read-only with Shift+Tab, and to YOLO, the mode Space starts it in, with Ctrl+Y.
    else if (!target.write(runtimeId === 'cli:deepseek' ? '\x19' : '\x1b[Z')) throw Error('Build mode key could not be sent.');
    let changed = false;
    for (let poll = 0; poll < 30; poll++) {
      await target.sleep(100);
      current();
      const next = cliBuildModeState(runtimeId, target.screen());
      const nextRail = target.screen().split(/\r?\n/).filter(line => /shift\+tab|open sidebar/i.test(line)).join('\n');
      if (next && (next !== state || (next === 'other' && nextRail !== previousRail))) { state = next; changed = true; break; }
    }
    if (!changed) throw Error('The CLI did not confirm leaving Plan mode.');
  }
  throw Error('The CLI did not confirm Build mode.');
}

/**
 * Presses the CLI's own mode key until its rail reads Plan. The key cycles: from Antigravity's accept-edits, the mode Space starts it in,
 * one Shift+Tab gives Auto, and in Plan it leaves Plan. A rail Space cannot read gets a single press.
 */
export async function cycleCliToPlanMode(runtimeId: string, key: string, target: {
  screen: () => string;
  isCurrent: () => boolean;
  write: (text: string) => boolean;
  sleep: (ms: number) => Promise<void>;
}) {
  const footer = () => target.screen().split(/\r?\n/).filter(line => line.trim()).slice(-6).join('\n');
  for (let press = 0; press < 6; press++) {
    if (!target.isCurrent()) throw Error('CLI connection or room changed. Plan mode cancelled.');
    const state = cliBuildModeState(runtimeId, target.screen());
    if (state === 'plan' || (!state && press > 0)) return;
    const before = footer();
    if (!target.write(key)) throw Error('CLI mode key could not be sent.');
    if (!state) return;
    for (let poll = 0; footer() === before && poll < 30; poll++) await target.sleep(100);
    if (footer() === before) break;
  }
  throw Error('The CLI did not confirm Plan mode.');
}
