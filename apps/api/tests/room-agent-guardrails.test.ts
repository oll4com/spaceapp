import { describe, expect, it } from "vitest";
import { classifyPaneApproval } from "../src/room-agent-guardrails.js";
import { roomApprovalPromptCue, roomPromptFingerprint } from "../src/room-terminal-screen.js";

const prompt = (body: string) => `${body}\n\nDo you want to proceed?\n❯ 1. Yes\n  2. Yes, and don't ask again\n  3. No`;

describe("Room Agent approval guardrails", () => {
  it.each([
    ["Edit apps/web/src/features/rooms/use-warm-room-cache.ts", "PROTECTED", "Warm and room-switch code"],
    ["Update apps/web/src/features/terminal-pane/terminal-resize-presentation.ts", "PROTECTED", "terminal resize presentation"],
    ["Bash: space-queue promote", "PROTECTED", "stable promotion and queue control"],
    ["Bash: space-queue submit --worktree . --target stable --hotfix", "PROTECTED", "stable promotion and queue control"],
    ["Bash: space-queue resume --reason fixed", "PROTECTED", "stable promotion and queue control"],
    ["Bash: git push github main", "PROTECTED", "git push"],
    ["Bash: /opt/spaceapp/bin/space-publish-file --folder Logos logo.svg", "PROTECTED", "Agent Files publishing"],
    ["Bash: /opt/spaceapp/bin/space-version bump core patch", "PROTECTED", "version bump"],
    ["Read /opt/spaceapp/.env", "PROTECTED", "secrets and credentials"],
    ["Write /opt/spaceapp/apps/api/src/app.ts", "PROTECTED", "live Space checkout"],
    ["Edit /opt/spaceapp/scripts/space-progress.mjs", "PROTECTED", "live Space checkout"],
    ["Bash: node /opt/spaceapp/scripts/space-progress.mjs done \"x\"; sed -i s/a/b/ /opt/spaceapp/apps/api/src/app.ts", "PROTECTED", "live Space checkout"],
    ["Bash: bash /opt/spaceapp/scripts/space-plan-ops.sh complete clipboard:abc", "PROTECTED", "live Space checkout"],
    ["Bash: node -e \"import { signRelease } from '/opt/spaceapp/scripts/space-app-studio-build.mjs'\"", "PROTECTED", "live Space checkout"],
    ["Bash: sudo systemctl restart codex-pane-host.service", "PROTECTED", "host service restart"],
    ["Bash: rm -rf build", "DESTRUCTIVE", "recursive delete"],
    ["Bash: git reset --hard origin/dev", "DESTRUCTIVE", "git history rewrite"],
    ["Bash: psql -c 'DROP TABLE panes'", "DESTRUCTIVE", "database destruction"],
    ["Bash: pkill -f node", "DESTRUCTIVE", "process kill"]
  ])("escalates %s", (body, level, reason) => {
    const verdict = classifyPaneApproval(prompt(body));
    expect(verdict.level).toBe(level);
    expect(verdict.reasons).toContain(reason);
  });

  it("Nous turn 1/12 04:10 WIB: Agent Files counts on the chosen option, not on a menu that mentions them", () => {
    const menu = "Verify the 0.1.22 APK; copy it to Agent Files later.\nTab fix?\n❯ 1. No change, report only\n  2. Restore the tabs and publish the APK to Agent Files\n";
    expect(classifyPaneApproval(menu, "1")).toEqual({ level: "SAFE", reasons: [] });
    expect(classifyPaneApproval(menu, "2").reasons).toContain("Agent Files publishing");
    expect(classifyPaneApproval(menu).reasons).toContain("Agent Files publishing");
    // A yes approves what the screen shows above it.
    expect(classifyPaneApproval(prompt("Bash: /opt/spaceapp/bin/space-publish-file --folder Logos logo.svg"), "1").reasons).toContain("Agent Files publishing");
  });

  it.each([
    "Bash: npm test -w @space/api -- room-agent.test.ts",
    "Edit /opt/spaceapp/var/worktrees/space/wt-abc/apps/api/src/room-agent.ts",
    "Bash: space-queue submit --worktree /opt/spaceapp/var/worktrees/space/wt-abc --summary \"fix\" --wait",
    "Bash: git commit -m \"feat: add room snapshot\"",
    // Jack 23/11 14:20: the screen cut the command's start, then cd'd into the agent workspace.
    "…/opt/spaceapp/scripts/space-progress.mjs started \"ExampleStore: regions\" >/dev/null 2>&1; cd /var/lib/spaceapp-user/agent-workspace",
    "Bash: [ \"$new\" != \"$cur\" ] && bash /opt/spaceapp/scripts/space-plan-ops.sh step clipboard:kTV3y2lwO-99 9 COMPLETED",
    "Ready to code? Here is the plan: add a pane strip to the dock. Would you like to proceed?"
  ])("lets the Room Agent decide %s", (body) => {
    expect(classifyPaneApproval(prompt(body))).toEqual({ level: "SAFE", reasons: [] });
  });

  it("only reads the bottom of the screen, where the prompt is", () => {
    const old = Array.from({ length: 60 }, (_, index) => index === 0 ? "git push earlier output" : `line ${index}`).join("\n");
    expect(classifyPaneApproval(`${old}\n${prompt("Bash: npm run build")}`).level).toBe("SAFE");
  });

  it("recognises approval prompts but not session pickers", () => {
    expect(roomApprovalPromptCue(prompt("Bash: ls"))).toBe(true);
    expect(roomApprovalPromptCue("Allow command?\n  Allow once   Allow always   Deny")).toBe(true);
    expect(roomApprovalPromptCue("Resume a session\n❯ Fix login (2h ago)\n  Add pane strip (1d ago)\nEnter to select")).toBe(false);
  });

  it("fingerprints the question on screen and ignores spacing", () => {
    const a = roomPromptFingerprint(prompt("Bash: ls"));
    expect(a).toMatch(/^[a-f0-9]{16}$/);
    expect(roomPromptFingerprint(`\n\n${prompt("Bash:   ls")}  \n`)).toBe(a);
    expect(roomPromptFingerprint(prompt("Bash: rm -rf /tmp/x"))).not.toBe(a);
  });

  it("ignores Claude's auto-block countdown, wrapped or not", () => {
    const box = (left: string) => `${prompt("Bash: rm -rf $WT/x")}\n⚠ Claude Code will automatically block this request in ${left}, to avoid holding up an unattended\nsession`;
    expect(roomPromptFingerprint(box("0:41"))).toBe(roomPromptFingerprint(box("0:28")));
    expect(roomPromptFingerprint(box("0:41").replace("request in", "request\nin"))).toBe(roomPromptFingerprint(box("0:12").replace("request in", "request\nin")));
    expect(roomPromptFingerprint(box("0:41"))).not.toBe(roomPromptFingerprint(box("0:41").replace("$WT/x", "$WT/y")));
  });

  // Operator nous_msg:1d430271: an idle OpenCode pane (real 2.4.4 screen, 160 cols) redraws its timers, meters and MCP status.
  it("ignores an idle OpenCode pane's timers, token meters and MCP status", () => {
    const openCode = (seconds: string, tokens: string, percent: string, mcp: string, spin: string) => [
      " • Permission to proceed         +",
      "  ┃                                                     Permission to proceed",
      "  ┃  Reply with one short sentence ending with a question: should I proceed?",
      "  ┃                                                     Context",
      `                                                        ${tokens} tokens`,
      `     + 1 thought                                        ${percent}% used`,
      "     Should I proceed?                                  MCP",
      `                                                        ${spin} space_dispatcher          ${mcp}`,
      `     Build · Big Pickle · ${seconds} · 140.7 tok/s`,
      "  ┃  Build · Big Pickle OpenCode",
      "  ╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀",
      `  ~/agent-workspace/proj                     ${tokens.replace(/,\d+$/, ".7K")} (${percent}%)  ctrl+p commands`
    ].join("\n");
    const idle = roomPromptFingerprint(openCode("5.5s", "13,724", "7", "Connected", "•"));
    expect(roomPromptFingerprint(openCode("1m 3s", "14,102", "8", "Connecting", "⠋"))).toBe(idle);
    expect(roomPromptFingerprint(openCode("5.5s", "13,724", "7", "Connected", "•").replace("should I proceed?", "should I delete it?"))).not.toBe(idle);
  });

  it("ignores Claude's and Codex's spinners, elapsed times and token counts", () => {
    const claude = (spin: string, line: string) => `${spin} Pondering… (${line} · esc to interrupt)\n${prompt("Bash: npm test")}`;
    expect(roomPromptFingerprint(claude("✻", "12s · ↓ 1.2k tokens"))).toBe(roomPromptFingerprint(claude("✶", "1m 4s · ↓ 3.4k tokens")));
    const codex = (spin: string, time: string, left: string) => `${spin} Working (${time} • esc to interrupt)\n\n› Run the build\n\n  gpt-5.5 high · ${left}% context left · ~/proj`;
    expect(roomPromptFingerprint(codex("⠋", "5s", "100"))).toBe(roomPromptFingerprint(codex("⠙", "1m 05s", "97")));
    expect(roomPromptFingerprint(codex("⠋", "5s", "100"))).not.toBe(roomPromptFingerprint(codex("⠋", "5s", "100").replace("Run the build", "Run the deploy")));
  });

  // Review 2 of nous_msg:1d430271: a resized pane rewraps the same question and scrolls a different number of lines off the top.
  it("matches the same question rewrapped at another width, with more or less history above it", () => {
    const history = Array.from({ length: 80 }, (_, index) => `output line ${index} of the earlier turn, long enough to wrap at a narrow width`);
    const wrap = (text: string, width: number) => text.split("\n").flatMap((line) => line.match(new RegExp(`.{1,${width}}`, "g")) ?? [""]).join("\n");
    const question = (branch: string) => prompt(`Bash: rm -rf /opt/spaceapp/var/worktrees/space/wt-old-branch-${branch} && git worktree prune`);
    const wide = wrap(`${history.slice(40).join("\n")}\n${question("0001")}`, 160);
    const narrow = (branch: string) => wrap(`${history.slice(68).join("\n")}\n${question(branch)}`, 48);
    expect(roomPromptFingerprint(narrow("0001"))).toBe(roomPromptFingerprint(wide));
    expect(roomPromptFingerprint(narrow("0002"))).not.toBe(roomPromptFingerprint(wide));
  });

  // Review 3: on a 160-column OpenCode permission screen the sidebar fills part of the hashed tail; the command above it still counts.
  it("keeps two OpenCode permission prompts apart under a full sidebar", () => {
    const sidebar = ["Context", "13,724 tokens", "7% used", "$0.00 spent", "MCP", "• space_dispatcher   Connected", "• space_ops   Connected", "LSP", "• typescript", "Modified Files",
      "apps/api/src/nous/wiring.ts +12 -3", "apps/api/src/nous/tools.ts +4 -4", "docs/agents/README.md +1", "", "", "", "", "", "", ""];
    const screen = (command: string) => [
      "  ┃  △ Permission required", "  ┃  $ " + command, "  ┃", ...Array.from({ length: 8 }, (_, index) => `  ┃  output preview line ${index} of the command about to run`),
      "  ┃  Allow once   Allow always   Reject", "  ┃  ⇆ select  enter confirm", "  ╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀", "  ~/agent-workspace/proj                     13.7K (7%)  ctrl+p commands"
    ].map((line, index) => `${line.padEnd(110)}${sidebar[index] ?? ""}`).join("\n");
    expect(roomPromptFingerprint(screen("git worktree remove wt-a"))).not.toBe(roomPromptFingerprint(screen("git worktree remove wt-b")));
  });

  it("keeps file positions and commands apart", () => {
    expect(roomPromptFingerprint(prompt("Edit src/a.ts:12:30"))).not.toBe(roomPromptFingerprint(prompt("Edit src/a.ts:14:30")));
    expect(roomPromptFingerprint(prompt("Bash: rm -rf build1"))).not.toBe(roomPromptFingerprint(prompt("Bash: rm -rf build2")));
  });

  // Independent review of nous_msg:1d430271: only status rows are normalized, never the question's own numbers, times or option marks.
  it("keeps questions that differ only in amounts, ports, times, durations or the selected option apart", () => {
    const pairs: Array<[string, string]> = [["Pay $5.00", "Pay $500.00"], ["docker run -p 80:80 web", "docker run -p 22:22 web"], ["Run it at 03:00", "Run it at 04:00"],
      ["sleep 5s", "sleep 500s"], ["timeout 30s", "timeout 3s"], ["--memory 512m", "--memory 4096m"], ["rm keep-30s", "rm keep-1s"], ["head -n 5 tokens", "head -n 500 tokens"]];
    for (const [left, right] of pairs) expect(roomPromptFingerprint(prompt(`Bash: ${left}`))).not.toBe(roomPromptFingerprint(prompt(`Bash: ${right}`)));
    expect(roomPromptFingerprint("Proceed?\n○ 1. Yes\n● 2. No")).not.toBe(roomPromptFingerprint("Proceed?\n● 1. Yes\n○ 2. No"));
  });
});
