import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DotFeedItem, DotProfile } from "@space/contracts";
import { DotFeed } from "../src/features/agent-pane/DotFeed.js";
import { DotInfoCard } from "../src/features/agent-pane/DotInfoCard.js";
import { CodexComposer } from "../src/features/agent-pane/CodexComposer.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";
// @ts-expect-error The proof module is plain JavaScript.
import { dotsDom } from "./dots-dom.mjs";

// The authenticated Dots proof reads the Dot pane through a fixed probe; this keeps the probe in step with the real pane.
// Moved from dots-proof-probe.test.tsx; the probe lives in tests/dots-dom.mjs, which the proof script imports.
vi.mock("../src/api.js", () => ({ api: {
  channels: vi.fn(async () => ({ providers: [], identities: [], threads: [] })),
  dotToolInvocations: vi.fn(async (dotId: string) => ({ dotId, items: [] })), dotDeliverables: vi.fn(async (dotId: string) => ({ dotId, items: [] })),
  dotComputer: vi.fn(async (dotId: string) => ({ dotId, workspace: { path: "/var/dots/x", exists: false, entries: [], totalEntries: 0, sortedAll: true },
    runs: [], goals: [], browsers: [], limits: { maxConcurrentTasks: 2, activeTasks: 0 } })),
  artifactFileUrl: (id: string) => `/api/artifacts/${id}/file`, agentFileDownloadUrl: (id: string) => `/api/agent-files/${id}/download`
} }));
vi.mock("../src/features/voice-input/VoiceInputProvider.js", () => ({ useOptionalVoiceInput: () => null, useVoiceInput: () => ({}) }));
beforeEach(() => {
  installSpaceRuntime(liveRuntime);
  // jsdom has no layout: every rendered element counts as visible for the probe.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{ width: 10, height: 10 }] as unknown as DOMRectList);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const dot = { dotId: `dot:${"1".repeat(32)}`, name: "Orbit", slot: 1, appearance: { character: "astronaut", accent: "slate" },
  preferences: {}, workLimits: { maxConcurrentTasks: 1, dailyBudgetUsd: null } } as unknown as DotProfile;
const probe = (action: string) => dotsDom('[data-space-pane-id="pane:probe"]', action, null) as Record<string, unknown>;
const item = (input: Partial<DotFeedItem>): DotFeedItem => ({ id: "m1", kind: "MESSAGE", author: "DOT", origin: "USER", content: "Answer", summary: null,
  status: "COMPLETED", createdAt: "2026-10-12T08:00:00.000Z", sessionId: "s1", roomId: "room:1", runId: null, conversationStart: false, link: null, attachments: [], ...input });
const feedProps = { dot: { name: "Orbit", character: "astronaut" as const }, hasOlder: false, loadingOlder: false, onLoadOlder: () => {}, onRetry: () => {},
  running: null, latestRun: null };
const composerProps = { paneTitle: "Probe", prompt: "", onPromptChange: () => {}, attachments: [], onRemoveAttachment: () => {}, onClearAttachments: () => {},
  onVoice: () => {}, onAddFiles: () => {}, voiceActive: false, voiceDisabled: false, isRunning: false, canSend: false, canInterrupt: false, canSelectModel: false,
  pending: false, onSend: () => {}, onStop: () => {}, modelCatalog: [], modelOptions: [], modelProviders: [], selectedModelConfigId: null,
  onModelConfigChange: async () => null };

describe("Dots proof probe", () => {
  it("reads the feed, its failed state and the four composer controls", () => {
    const failed = render(<div data-space-pane-id="pane:probe"><div className="dots-chat-shell"><DotFeed {...feedProps} items={[]} status="unavailable" /></div></div>);
    expect(probe("feed-state")).toMatchObject({ unavailableVisible: true, retryVisible: true, welcomeVisible: false, ready: false });
    failed.unmount();
    render(<div data-space-pane-id="pane:probe"><div className="dots-chat-shell">
      <DotFeed {...feedProps} status="ready" items={[item({ id: "u1", author: "USER", content: "Question" }), item({ id: "d1" })]} />
      <CodexComposer {...composerProps} variant="dot" />
    </div></div>);
    expect(probe("feed-state")).toMatchObject({ unavailableVisible: false, ready: true });
    expect(probe("home")).toMatchObject({ feedVisible: true, userMessages: 1, dotMessages: 1, roomAgentLabel: false, tabs: 0, chips: 0,
      historySelect: false, settingsGear: false, composer: { add: true, voice: true, send: true, modelPicker: false, shortcuts: false, variables: false } });
  });

  it("reads the details card's position and contents", async () => {
    render(<div data-space-pane-id="pane:probe"><div className="dots-chat-shell" data-panel="docked">
      <DotInfoCard dot={dot} roomId="room:1" visible working={false} lastActiveAt={null} sessionId={null} onCall={() => {}} callDisabledReason={null}
        onClose={() => {}} overlay={false} />
    </div></div>);
    expect(probe("card")).toMatchObject({ open: true, docked: true, overlay: false, call: true, computer: true });
  });
});
