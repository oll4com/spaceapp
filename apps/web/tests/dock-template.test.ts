/* @vitest-environment node */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Operator 19/12 (video): docks had different scrollbars, scroll places, padding and spacing. Every dock, also a new one,
// sits on the dock-kit template: a padded .dock-kit-dock with one .dock-kit-list, or a whole-dock scrolling .dock-panel.
const src = fileURLToPath(new URL("../src/", import.meta.url));
const read = (path: string) => readFileSync(src + path, "utf8");

const dockFiles: Record<string, string> = {
  rooms: "features/rooms-dock/RoomsDockPanel.tsx",
  nous: "features/nous/NousDock.tsx",
  notifications: "features/notifications/NotificationCenterDock.tsx",
  "room-agent": "features/room-agent/RoomAgentDock.tsx",
  "shared-chat": "features/council/CouncilDock.tsx",
  media: "features/media-dock/MediaDock.tsx",
  streaming: "features/streaming/StreamingDock.tsx",
  "source-control": "features/source-control/SourceControlDock.tsx",
  "agent-files": "features/agent-files/AgentFilesDock.tsx",
  clipboard: "features/clipboard-dock/ClipboardDock.tsx",
  tasks: "features/task-dock/TaskDock.tsx",
  vault: "features/vault/VaultDock.tsx",
  links: "features/user-links/UserLinks.tsx",
  settings: "features/settings/AgentSettingsDock.tsx",
  health: "features/health/HealthDock.tsx",
  cli: "features/cli-dock/CliDock.tsx",
  "agent-sessions": "features/agent-sessions/AgentSessionsDock.tsx"
};

describe("dock template", () => {
  it("covers every dock, and each dock renders on the template", () => {
    const union = read("features/docks/dock-types.ts").match(/export type SideSurface =([^;]+);/)?.[1] ?? "";
    const ids = [...union.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    expect(ids.length).toBeGreaterThan(0);
    expect(Object.keys(dockFiles).sort()).toEqual([...ids].sort());
    for (const [id, file] of Object.entries(dockFiles)) {
      // The Rooms dock panel keeps the template padding and gap in rooms-dock.css.
      expect(read(file), id).toMatch(id === "rooms" ? /side-surface-room-panel/ : /\b(dock-kit-dock|dock-panel)\b/);
    }
  });

  it("gives every dock one scrollbar look and puts the main list's scrollbar at the dock edge", () => {
    const kit = read("features/dock-kit/dock-kit.css");
    expect(kit).toContain("--dock-pad: 0.75rem;");
    expect(kit).toMatch(/:where\(\.side-surface, \.workspace-dock-detail\) \{\s*scrollbar-color: var\(--dock-border-strong\) transparent;/);
    expect(kit).toMatch(/:where\(\.side-surface, \.workspace-dock-detail\) :where\(\*\) \{\s*scrollbar-width: thin;/);
    expect(kit).toMatch(/\.dock-kit-dock > :is\(\.dock-kit-list,[^{]*\{\s*margin-inline-end: calc\(-1 \* var\(--dock-pad, 0\.75rem\)\);\s*padding-inline-end: calc\(var\(--dock-pad, 0\.75rem\) - var\(--dock-scrollbar, 0px\)\);/);
    // The scrollbar's space comes out of the padding, so cards end where the toolbar ends.
    expect(kit).toContain("--dock-pad-end: calc(var(--dock-pad) - var(--dock-scrollbar, 0px));");
    expect(read("features/docks/SideSurfaceFrame.tsx")).toContain('setProperty("--dock-scrollbar"');
    expect(read("features/rooms-dock/rooms-dock.css")).toMatch(/\.room-list \{[^}]*margin: 0 calc\(-1 \* var\(--dock-pad, 0\.75rem\)\) 0 -0\.25rem;\s*padding: 0 calc\(var\(--dock-pad, 0\.75rem\) - var\(--dock-scrollbar, 0px\)\) 0 0\.25rem;[^}]*scrollbar-gutter: stable;/);
    expect(read("styles.css")).toMatch(/\.dock-panel \{[^}]*padding: var\(--dock-pad, 0\.75rem\);[^}]*gap: var\(--dock-gap, 0\.6rem\);/);
  });

  it("keeps the theme-wide button rules out of the docks, so ghost, primary and danger tones show", () => {
    const outside = ":where(:not(.side-surface *, .workspace-dock-detail *, .dock-kit-confirm *))";
    const themed = read("styles.css").split("\n").filter((line) => /^\s*\.space-shell\[data-room-theme\] button(:hover:not\(:disabled\)|:focus-visible)?:where/.test(line));
    expect(themed).toHaveLength(3);
    for (const line of themed) expect(line).toContain(outside);
    expect(read("features/ui-theme/modern-theme.css")).not.toMatch(/\[data-ui-theme="modern"\] :where\(button[,)]/);
  });

  it("lets no dock stylesheet set its own scrollbar colour", () => {
    const dirs = new Set(Object.values(dockFiles).map((file) => file.replace(/[^/]+$/, "")));
    const own = [...dirs].flatMap((dir) => readdirSync(src + dir).filter((name) => name.endsWith(".css"))
      .filter((name) => read(dir + name).includes("scrollbar-color")).map((name) => dir + name));
    expect(own).toEqual([]);
  });
});
