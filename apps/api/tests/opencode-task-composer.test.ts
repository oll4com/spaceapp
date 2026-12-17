import { describe, expect, it } from "vitest";
import { atEmptyPrompt } from "../src/room-agent-autopilot.js";
import type { RoomPaneObservation } from "../src/room-pane-control.js";
import { roomComposerEmpty } from "../src/room-terminal-screen.js";

// 9-10/12 Bruno/Dana and Kate (OpenCode, GLM): after a pane's first turn its observation text is the native transcript, so every
// later scheduled task (task:XLv_ofX-egAV) read as "holding a draft Space did not type" and was skipped.
const box = (status: string, row = "") => `┃\n┃  ${row}\n┃\n┃  ${status}\n╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀\n /opt/spaceapp   15.6K (1%)  ctrl+p commands`;
const wide = box("Build · GLM-5.4 Space Gateway");
const narrow = box("Build   GLM-5.4 Space Gateway");
const transcript = "**What matches (14 rows)**\n- Job funnel: 6822 rows.\n\nNothing was archived, sent or stopped by hand.";
const observed = (extra: Partial<RoomPaneObservation>): RoomPaneObservation => ({ paneId: "pane:dana", title: "Dana", runtimeId: "cli:opencode",
  sessionId: "cli_session:zPlTr0D9sdyA", state: "IDLE", nativeTaskRef: null, modelId: "glm-5.4", nativeMode: "build", checkedAt: "2026-12-10T02:30:00.000Z",
  tasks: [], promptFingerprint: "fp", ...extra });

describe("OpenCode pane composer for scheduled tasks", () => {
  it("reads the screen, not the transcript, when the observation carries both", () => {
    expect(atEmptyPrompt(observed({ text: transcript }))).toBe(false);
    expect(atEmptyPrompt(observed({ text: transcript, screenText: wide }))).toBe(true);
    expect(atEmptyPrompt(observed({ text: transcript, screenText: box("Build · GLM-5.4 Space Gateway", "half-written draft") }))).toBe(false);
  });

  it("reads a narrow pane's separator-less status row as the composer's", () => {
    expect(roomComposerEmpty(narrow)).toBe(true);
    expect(roomComposerEmpty(box("Build   GLM-5.4 Space Gateway", "half-written draft"))).toBe(false);
  });

  // 17/12 audit: task:QxUqGwhZU2yO was dropped 16/12 09:43Z after 180 min as "holding a draft"; its status row showed no agent name.
  it("reads a status row without Build/Plan, right above the box's bottom border", () => {
    const quoted = "┃\n┃\n┃\n┃  Claude Opus 4.6 (Amazon… · low\n╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀\n/opt/spaceapp:main      103.7K (52%)";
    expect(roomComposerEmpty(quoted)).toBe(true);
    expect(roomComposerEmpty(box("Claude Opus 4.6 (Amazon… · low", "half-written draft"))).toBe(false);
  });
});
