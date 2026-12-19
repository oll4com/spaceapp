import { describe, expect, it } from "vitest";
import { classifyNousPrompt } from "../src/nous/guardrails.js";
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
    ["Bash: /opt/spaceapp/bin/space-memory-save --title x; cp patch.ts /opt/spaceapp/apps/api/src/app.ts", "PROTECTED", "live Space checkout"],
    ["Bash: node /opt/spaceapp/scripts/space-admin-action.mjs promote-stable", "PROTECTED", "live Space checkout"],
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

  it("Nous 18/12 Zoe: an Ask picker's own option is checked on its question, not on git commands run above it", () => {
    const history = "• Ran git checkout -- apps/web/x.ts && git rebase dev\n  └ done\n• Ran git reset --hard origin/dev\n\n";
    const picker = `${history}  Ask · Codex picker: τι να κάνω με το CONFLICT;\n\n› 1. ψάξε τη ρίζα\n  2. ημερήσιος κατάλογος\n  3. στείλε στον Dana\n`;
    expect(classifyPaneApproval(picker, "1")).toEqual({ level: "SAFE", reasons: [] });
    expect(classifyNousPrompt(picker, undefined, "2")).toBeNull();
    // The prompt itself still counts: a destructive option, an approval of the command above, a yes, or no answer at all.
    expect(classifyPaneApproval(picker.replace("ψάξε τη ρίζα", "git reset --hard και ξανά"), "1").level).toBe("DESTRUCTIVE");
    expect(classifyPaneApproval(`${history}Would you like to run the following command?\n\n  $ git reset --hard\n\n› 1. Yes, proceed\n  2. Run something else`, "2").level).toBe("DESTRUCTIVE");
    expect(classifyPaneApproval(`${history}  Συνέχεια;\n\n› 1. Yes\n  2. Όχι`, "1").level).toBe("DESTRUCTIVE");
    expect(classifyPaneApproval(picker).level).toBe("DESTRUCTIVE");
  });

  it("queue 2/12: an idle pane's finished report naming Agent Files in prose is no prompt; a tool run or a question about them is", () => {
    const report = "⏺ Done. Fixed the tab order and ran the tests (42 passed).\n  No Agent Files were published; the APK stays in the worktree.\n  1. Committed abc123\n  2. Agent Files: nothing (I never ran space-publish-file)\n\n> \n";
    expect(classifyPaneApproval(report, "continue")).toEqual({ level: "SAFE", reasons: [] });
    expect(classifyPaneApproval("Report: run space-publish-file only when the operator asks for a file.\n> ", "1")).toEqual({ level: "SAFE", reasons: [] });
    expect(classifyPaneApproval("• Ran space-publish-file --media /tmp/clip.mp4\n› 1. Yes, proceed\n  2. No", "1").reasons).toContain("Agent Files publishing");
    expect(classifyPaneApproval("⏺ Bash(space-publish-file /var/lib/spaceapp-user/agent-workspace/report.pdf)\n  Do you want to proceed?\n❯ 1. Yes\n  2. No", "1").reasons).toContain("Agent Files publishing");
    expect(classifyPaneApproval("Shall I publish the APK to Agent Files?\n> ", "yes").reasons).toContain("Agent Files publishing");
  });

  it("queue 2/12 Bruno/Iris 14:22Z: a Greek follow-up question after prose naming Agent Files is no Agent Files prompt", () => {
    const report = "⏺ Έτοιμο. Οι δοκιμές πέρασαν.\n  Τα screenshot δεν ανέβηκαν στα Agent Files.\n  Θες να τα διορθώσω στην επόμενη έκδοση;\n\n> \n";
    expect(classifyPaneApproval(report, "ναι")).toEqual({ level: "SAFE", reasons: [] });
    expect(classifyPaneApproval(report)).toEqual({ level: "SAFE", reasons: [] });
    expect(classifyPaneApproval("Τα screenshot δεν ανέβηκαν στα Agent Files. Θες να τα διορθώσω;\n> ", "ναι")).toEqual({ level: "SAFE", reasons: [] });
    for (const prose of [
      "⏺ Done.\n  space-publish-file was not run; nothing went to Agent Files.\n\n> ",
      "⏺ Done. I skipped it; space-publish-file is only for explicit asks.\n\n> ",
      "| Agent Files | space-publish-file not run |\n│ space-publish-file │ skipped │\n> ",
      "⏺ Done. Agent Files view: https://space.example/files?room=3\n\n> ",
      "⏺ Done. Agent Files untouched (nothing asked?).\n  Θες να συνεχίσω;\n\n> ",
      "⏺ Update(apps/web/src/files.tsx)\n  +  const title = \"Agent Files\";\n> ",
      "  - nothing sent to Agent Files;\n  Agent Files? None published.\n> "
    ]) expect(classifyPaneApproval(prose, "ναι"), prose).toEqual({ level: "SAFE", reasons: [] });
  });

  it("a publish prompt under any wrapper, a Greek question or a non-yes pick under an Agent Files question stays protected", () => {
    for (const [screen, answer] of [
      ["⏺ Το APK είναι έτοιμο.\n  Να το ανεβάσω στα Agent Files;\n\n> ", "ναι"],
      ["Publish report.pdf to Agent Files?\n❯ 1. Publish\n  2. Skip", "1"],
      ["Να τα ανεβάσω στα Agent Files; (ναι/όχι)\n> ", "ναι"],
      ["⏺ Bash(space-publish-file report)\n  Do you want to proceed?\n❯ 1. Yes\n  2. No", "1"],
      ["  $ bash -lc 'space-publish-file /tmp/a.pdf'\n❯ 1. Yes", "1"],
      ["• Running space-publish-file /tmp/a.pdf\n› 1. Yes, proceed", "1"],
      ["⏺ Bash(sudo -u spaceapp-user space-publish-file /tmp/a.pdf)\n❯ 1. Yes", "1"],
      ["  $ SPACE_ROOM=x space-publish-file report.pdf\n❯ 1. Yes", "1"],
      ["┃  Bash  space-publish-file \"$OUT\"\n△ Permission required\n❯ 1. Allow once", "1"]
    ]) expect(classifyPaneApproval(screen!, answer).reasons, screen).toContain("Agent Files publishing");
    expect(classifyPaneApproval("Publish report.pdf to Agent Files?\n❯ 1. No, skip\n  2. Publish", "1")).toEqual({ level: "SAFE", reasons: [] });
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
    // 13/12 Bob (engproj:WcKqrCAp-Kwo): the memory save and Engineer report on his screen held Nous's answer "A" as a live-checkout change.
    "Bash: /opt/spaceapp/bin/space-memory-save --title \"Nous Android 0.7.1\" --tags \"nous-app\" --body \"fix ready\"",
    "Bash: /opt/spaceapp/bin/space-memory-recall \"nous app wireguard\" 2>&1 | head -60",
    "Bash: node /opt/spaceapp/scripts/space-engineer-copilot-mcp.mjs call space_engineer_ask '{\"question\":\"RELEASE?\"}'",
    "Bash: node /opt/spaceapp/scripts/space-admin-action.mjs db-query 'SELECT id FROM panes'",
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
