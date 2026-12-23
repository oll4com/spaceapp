import { describe, expect, it } from "vitest";
import { projectRoomTerminalScreen } from "../src/room-terminal-screen.js";
import { roomComposerEmpty, roomComposerHolds, roomComposerNotReady, roomTerminalMode, roomTerminalState } from "../src/cli-adapters/screen.js";

// Rails captured from the installed TUIs (omp 18.6.3, qodercli 1.1.58, droid 0.234.0).
describe("Room Agent mode readback for Oh My Pi, Qoder and Droid", () => {
  it("reads Oh My Pi Plan from its status rail and nothing from prose", () => {
    const build = " π > ⟳ GPT-6 Sol > 📁 /etc ▶─1%────┃──1.1M─\n╰─                     ⇧⇥ to change thinking effort";
    const plan = " Plan mode enabled.\n π > ⟳ GPT-6 Sol > 🗺 Plan > 📁 /etc ▶─1%────┃──1.1M─\n╰─    ⇧⇥ to change thinking effort";
    expect(roomTerminalMode("cli:omp", build, ["build", "plan"])).toBe("build");
    expect(roomTerminalMode("cli:omp", plan, ["build", "plan"])).toBe("plan");
    expect(roomTerminalMode("cli:omp", plan.replace("Plan >", "Plan ⏸ >"), ["build", "plan"])).toBe("paused");
    expect(roomTerminalMode("cli:omp", "I will switch to plan mode now.", ["build", "plan"])).toBeNull();
  });

  it("reads every Reasonix mode from its rail, never from the modes its hint lists", () => {
    const rail = (mode: string) => `────\n ❯\n────\n   ${mode}  · ready · Shift+Tab read-only/ask/auto/YOLO/plan · Ctrl+Y YOLO      MODEL deepseek-flash`;
    for (const [label, mode] of [["YOLO", "yolo"], ["Plan", "plan"], ["Read only", "read-only"], ["Ask", "ask"], ["Auto", "auto"]])
      expect(roomTerminalMode("cli:deepseek", rail(label!))).toBe(mode);
  });

  it("reads an Oh My Pi turn from its spinner rail, whatever activity line it shows (omp 18.12.1)", () => {
    expect(roomTerminalState("  ⎋ Running requested shell command\n ⠋ 3s > ◔ GPT-6 Sol > 🌳 …c8ec ▶─3%────┃──1.1M─\n╰─")).toBe("RUNNING");
    expect(roomTerminalState(" π > ◔ GPT-6 Sol > 🌳 …c8ec ▶─3%────┃──1.1M─\n╰─                     ⇧⇥ to change thinking effort")).toBe("IDLE");
  });

  it("reads Qoder's permission mode and its separate Plan flag", () => {
    const rail = (mode: string) => `──────\n ${mode}        1 AGENTS.md file · 2 MCP servers · 55 skills\n──────\n >   Type your message\n──────\n Qwen3.8-Flash Model · ctx 0% · /etc`;
    expect(roomTerminalMode("cli:qoder", rail("YOLO Shift+Tab to Auto Mode"))).toBe("yolo");
    expect(roomTerminalMode("cli:qoder", rail("Auto Mode Shift+Tab to Don't Ask"))).toBe("auto mode");
    expect(roomTerminalMode("cli:qoder", rail("Don't Ask Shift+Tab to Default"))).toBe("don't ask");
    expect(roomTerminalMode("cli:qoder", rail("Shift+Tab to Accept Edits"))).toBe("default");
    expect(roomTerminalMode("cli:qoder", rail("Accept Edits Shift+Tab to YOLO"))).toBe("accept edits");
    expect(roomTerminalMode("cli:qoder", rail("YOLO Shift+Tab to Auto Mode | plan on"))).toBe("plan");
  });

  it("reads Droid Spec mode from its composer title", () => {
    const screen = (title: string) => ` Auto (High) · allow all commands        GPT-6.1 Sol (High)\n╭${title}──────╮\n│ > Try something │\n╰──────────────╯\n? for help`;
    expect(roomTerminalMode("cli:droid", screen("── Spec ─"), ["build", "plan"])).toBe("plan");
    expect(roomTerminalMode("cli:droid", screen("────────"), ["build", "plan"])).toBe("build");
  });

  it("reads Droid in a narrow pane (rail \"Auto…\") and the running turns of Droid, Qoder and Cursor", () => {
    const idle = " Auto… Claude Opus 5.5 API credits (High)\n╭──────╮\n│ >    │\n╰──────╯\n[⏱ 2m 36s] ? for help        MCP ✓ | IDE ◌";
    expect(roomTerminalMode("cli:droid", idle, ["build", "plan"])).toBe("build");
    expect(roomTerminalState(idle)).toBe("IDLE");
    expect(roomTerminalState(" ⠙ Thinking… (esc to interrupt)\n──────\n >   Type your message\n──────\n Qwen3.8-Flash Model · ctx 0% · /etc")).toBe("RUNNING");
    expect(roomTerminalState("──────\n >   Type your message\n──────\n Qwen3.8-Flash Model · ctx 0% · /etc")).toBe("IDLE");
    expect(roomTerminalState("  ⬢ Generating..  ctrl+c to stop\n → Add a follow-up")).toBe("RUNNING");
    expect(roomTerminalState(` ⠋ Executing...  (Press ESC to stop)\n${idle.replace("│ >    │", "│ > Enter to steer · Ctrl+Enter to queue │")}`)).toBe("RUNNING");
  });
});

// Bottom rows captured in tmux on 2026-12-22 (grok 1.0.116, droid 0.244, cursor 2026.12.15, omp 19.1, qwen 0.29.4, qodercli 1.1.88, copilot 1.0.129, agy 1.6.1).
describe("native composers of the thin CLIs", () => {
  const rule = "─".repeat(60);
  const box = (rows: string[], bottom = `╰${rule}╯`) => [`╭${rule}╮`, ...rows.map((row) => `│ ${row.padEnd(58)} │`), bottom].join("\n");
  const composers: Record<string, { screen: (rows: string[]) => string; prompt: string; empty: string }> = {
    grok: { prompt: "❯ ", empty: "❯", screen: (rows) => `Read Terms.\n${box(rows, "╰──────── Grok 4.7 (high) · always-approve ─╯")}\n  Shift+Tab:mode  │  Ctrl+x:shortcuts` },
    droid: { prompt: "> ", empty: '> Try "Write unit tests for this file"', screen: (rows) => ` Auto (High) · allow all commands   Claude Opus 5.5\n${box(rows)}\n? for help        MCP ✓ | IDE ◌` },
    cursor: { prompt: "→ ", empty: "→ Plan, search, build anything", screen: (rows) => `  Cursor Agent\n\n${rows.map((row) => `  ${row}`).join("\n")}\n\n  Auto                 Run Everything\n  /etc` },
    omp: { prompt: "", empty: "                    ⇧⇥ to change thinking effort", screen: (rows) => ` π > ◒ GPT-6.2 Sol > 📁 /etc ▶─1%────┃──1.1M─\n╰─ ${rows.join("\n ")}` },
    qwen: { prompt: "* ", empty: "*   Type your message or @path/to/file", screen: (rows) => `  > /plan\n  Enabled.\n  ${rule}\n${rows.map((row) => `  ${row}`).join("\n")}\n  ──────── YOLO mode (shift + tab to cycle) ──\n  ➜ etc · qwen3.7-max` },
    qoder: { prompt: "> ", empty: ">   Type your message or @path/to/file", screen: (rows) => ` ${rule}\n YOLO Shift+Tab to Auto Mode\n${rule}\n${rows.map((row) => ` ${row}`).join("\n")}\n${rule}\n Claude Opus 5.5 · /etc` }
  };

  it.each(Object.entries(composers))("reads %s's empty composer and its draft", (_cli, { screen, prompt, empty }) => {
    expect(roomComposerEmpty(screen([empty]))).toBe(true);
    expect(roomComposerNotReady(screen([empty]))).toBeNull();
    const draft = screen([`${prompt}Count from 1 to 60, one number per line.`, "  Then write done.\u200b"]);
    expect(roomTerminalState(draft)).toBe("IDLE");
    expect(roomComposerEmpty(draft)).toBe(false);
    expect(roomComposerNotReady(draft)).toBe("its composer holds text");
    expect(roomComposerHolds(draft, "Count from 1 to 60, one number per line.\nThen write done.")).toBe(true);
    expect(roomComposerHolds(screen([empty]), "Then write done.")).toBe(false);
  });

  it("reads a boxed question, an arrow or a bullet in an answer as no empty composer", () => {
    expect(roomComposerEmpty(box(["❯ 1. Yes", "  2. No"]))).toBe(false);
    expect(roomComposerEmpty(`Steps:\n\n→\n\n${rule}\n❯ my draft\n${rule}`)).toBe(false);
    expect(roomComposerNotReady(`${rule}\n* one\n* two\n\ntext`)).toBeNull();
  });

  it("reads Antigravity's mode hint cut by a narrow pane as an empty composer", () => {
    const screen = `${rule}\n> Accept-edits mode: file edits auto-approve...\n${rule}\n? for shortcuts`;
    expect(roomComposerEmpty(screen)).toBe(true);
    expect(roomTerminalMode("cli:gemini", screen)).toBe("accept-edits");
  });

  it("blanks a placeholder whose first letter the cursor inverts, and keeps Cursor's faint arrow", async () => {
    const undimmed = (row: string) => projectRoomTerminalScreen([row], 60, 1, false, true);
    expect(await undimmed("  \x1b[2m→ \x1b[0;7mA\x1b[0;2mdd a follow-up\x1b[0m")).toBe("  →");
    expect(await undimmed('❯ \x1b[2mTry "a → b"\x1b[0m')).toBe("❯");
    expect(await undimmed("❯ hell\x1b[7mo\x1b[0m")).toBe("❯ hello");
  });

  it("reads the mode rails of Copilot, Grok, Cursor and Antigravity", () => {
    const { grok, cursor } = composers;
    expect(roomTerminalMode("cli:copilot", "❯\n────\n ← open sidebar · Interactive · Allow All · / commands · ? help   Copilot Fusion")).toBe("interactive");
    expect(roomTerminalMode("cli:copilot", "❯\n────\n Plan · Allow All · / co… Copilot Fusion")).toBe("plan");
    expect(roomTerminalMode("cli:grok", grok!.screen(["❯"]))).toBe("build");
    expect(roomTerminalMode("cli:grok", grok!.screen(["❯"]).replace("· always", "· plan · always"))).toBe("plan");
    expect(roomTerminalMode("cli:cursor", cursor!.screen(["→ hello"]))).toBe("agent");
    expect(roomTerminalMode("cli:cursor", cursor!.screen(["→ hello"]).replace("  Auto", "  Plan (shift+tab to cycle)\n  Auto"))).toBe("plan");
    expect(roomTerminalMode("cli:gemini", ">\n────\n? for shortcuts      plan · Gemini Helium · high")).toBe("plan");
    expect(roomTerminalMode("cli:gemini", ">\n────\n? for shortcuts      Gemini Helium · high")).toBe("default");
    expect(roomTerminalMode("cli:droid", " Auto (High) Claude Opus 5.5 API credits (High)\n╭──────╮\n│ >    │\n╰──────╯\n? for help")).toBe("build");
  });

  it.each([" ⠧ Waiting for response… 0.6s        0.6s ⇣1.81k [stop]", " ⠦ Responding… 0.5s     3.7s ⇣2.10k [stop]", " Plan · Allow All · ◉ Working ctrl+c interrupt", " Plan · Allow All · ○ Working ctrl+c interrupt"])(
    "reads a running turn from %s", (row) => expect(roomTerminalState(`${row}\n❯`)).toBe("RUNNING"));
});
