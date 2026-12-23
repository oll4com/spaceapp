import { MAX_CLI_IMAGE_PREVIEW_LIMIT, MIN_CLI_IMAGE_PREVIEW_LIMIT, normalizeCliImagePreviewLimit } from "../../cli-upload-settings.js";
import {
  MAX_WARM_ROOM_CONNECTED_PANE_LIMIT,
  MIN_WARM_ROOM_CONNECTED_PANE_LIMIT,
  normalizeWarmRoomConnectedPaneLimit
} from "../../warm-room-settings.js";
import { CliRuntimeSettingsCard } from "../cli-runtime-settings/CliRuntimeSettingsCard.js";
import { CliProvidersSettingsCard } from "../cli-providers-settings/CliProvidersSettingsCard.js";
import { T3CodeServiceSettingsCard } from "../t3code-settings/T3CodeServiceSettingsCard.js";
import { CliPaneControlsSettingsCard } from "../voice-input/CliPaneControlsSettingsCard.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { CodeXml, Gauge, GitBranch, Images, MousePointer2 } from "../ui-theme/app-icons.js";
import { SettingsDisclosure, SettingsSections } from "../settings/SettingsDisclosure.js";
import { DockFullscreenButton, DockNotice, useDockFullscreen } from "../dock-kit/DockKit.js";
import { useWorkspaceSurface } from "../ui-theme/WorkspaceSurface.js";
import { useUiText } from "../ui-language/ui-language.js";
import { SettingsLabel } from "../settings/SettingsLabel.js";
import { publicInstall } from "../pane-visibility/server-modules.js";

interface CliDockProps {
  canManage: boolean;
  cliImagePreviewLimit: number;
  warmRoomEnabled: boolean;
  warmConnectedPaneLimit: number;
  defaultWorktreeEnabled?: boolean;
  onCliImagePreviewLimitChange: (limit: number) => void;
  onWarmRoomEnabledChange: (enabled: boolean) => void;
  onWarmConnectedPaneLimitChange: (limit: number) => void;
  onDefaultWorktreeEnabledChange?: (enabled: boolean) => void;
  onOpenRestartAll: () => void;
  restartAllPending: boolean;
}

export function CliDock({
  canManage,
  cliImagePreviewLimit,
  warmRoomEnabled,
  warmConnectedPaneLimit,
  defaultWorktreeEnabled = true,
  onCliImagePreviewLimitChange,
  onWarmRoomEnabledChange,
  onWarmConnectedPaneLimitChange,
  onDefaultWorktreeEnabledChange,
  onOpenRestartAll,
  restartAllPending
}: CliDockProps) {
  const t = useUiText();
  const inWorkspaceMenu = useWorkspaceSurface();
  const [isFullscreen, setIsFullscreen] = useDockFullscreen();
  return (
    <div className={`dock-panel settings-dock cli-dock${isFullscreen ? " is-fullscreen" : ""}`} role={isFullscreen ? "dialog" : undefined}
      aria-modal={isFullscreen || undefined} aria-label={isFullscreen ? t("CLI tools") : undefined}>
      {inWorkspaceMenu ? null : <div className="settings-dock-toolbar">
        {isFullscreen ? <h2 className="settings-dock-fullscreen-title">{t("CLI tools")}</h2> : null}
        <DockFullscreenButton name="CLI tools" active={isFullscreen} onToggle={() => setIsFullscreen((value) => !value)} />
      </div>}
      <SettingsSections>
      {/* The shell header already names this dock; only the role explanation stays here. */}
      {!canManage ? <DockNotice tone="info">{t("The ADMIN role can manage CLI runtimes.")}</DockNotice> : null}

      <CliRuntimeSettingsCard
        canManage={canManage}
        onOpenRestartAll={onOpenRestartAll}
        restartAllPending={restartAllPending}
        disclosures
      />

      <CliProvidersSettingsCard canManage={canManage} />

      {canManage && !publicInstall() ? (
        <SettingsDisclosure title="T3 Code" description="Status, version, on/off and restart of the managed T3 Code service." scope="Installation" icon={CodeXml}
          help="Shows the T3 Code service that powers T3 Code panes on this server, and lets you turn it on or off or restart it.">
          <T3CodeServiceSettingsCard />
        </SettingsDisclosure>
      ) : null}

      <SettingsDisclosure title="CLI pane controls" description="Buttons and menus inside AI coding panes." scope="Your account" icon={MousePointer2}
        help="Choose which buttons float over AI coding panes (CLI panes) and which commands the Shortcuts menu lists. Hiding a button doesn't switch its feature off."
        keywords="terminal cli shortcuts right-click context menu buttons mic model stop turn plans variables">
        <CliPaneControlsSettingsCard />
      </SettingsDisclosure>

      <SettingsDisclosure title="Git worktrees" description="Whether new CLI panes work on their own branch copy." scope="Your account" icon={GitBranch}
        help="Choose whether new CLI panes in rooms with a project folder start on their own Git worktree or work directly in the project folder.">
        <section className="agent-settings-card settings-flat-card cli-worktree-settings-card" aria-label="Git Worktrees default settings">
          <SpaceToggle
            className="settings-flat-row settings-flat-toggle-row default-worktree-toggle"
            name="default-worktree-enabled"
            ariaLabel="Enable isolated worktrees by default"
            label="Isolated worktrees by default"
            help="In rooms with a project folder, each new CLI pane works in its own Git worktree (a separate branch copy), so it cannot change your main checkout until you merge it."
            checked={Boolean(defaultWorktreeEnabled)}
            onChange={(checked) => onDefaultWorktreeEnabledChange?.(checked)}
          />
        </section>
      </SettingsDisclosure>

      <SettingsDisclosure title="Room cache" description="Keep recently used rooms ready for your account." scope="Your account" icon={Gauge}
        help="Keeps recently used rooms ready in this browser. To keep fewer rooms in memory, lower Room limit in Settings → Workspace → Rooms, or turn the cache off.">
      <section className="agent-settings-card settings-flat-card warm-room-cache-settings-card" aria-label="Warm room cache settings">
        <div className="agent-settings-section-title settings-flat-heading">
          <Gauge aria-hidden="true" />
          <span>
            <strong>Warm room cache</strong>
            <small>{warmRoomEnabled ? t("Room limit sets how many rooms stay ready, including the active room.") : t("Disabled in this browser.")}</small>
          </span>
        </div>
        <SpaceToggle
          className="settings-flat-row settings-flat-toggle-row warm-room-enable-toggle"
          name="warm-room-cache-enabled"
          ariaLabel="Enable warm room cache"
          label="Warm room cache"
          help="When on, recently used rooms stay loaded up to your Room limit. When off, only the active room stays loaded. CLIs keep running on the server either way."
          checked={warmRoomEnabled}
          onChange={onWarmRoomEnabledChange}
        />
        <label className="settings-flat-row">
          <SettingsLabel label="Warm connected pane limit" help="This pane preference is saved. Warm uses your Room limit, not this pane count, to decide which rooms to keep ready." />
          <input
            className="settings-flat-control"
            type="number"
            min={MIN_WARM_ROOM_CONNECTED_PANE_LIMIT}
            max={MAX_WARM_ROOM_CONNECTED_PANE_LIMIT}
            step={1}
            aria-label="Warm connected pane limit"
            name="warm-connected-pane-limit"
            value={warmConnectedPaneLimit}
            disabled={!warmRoomEnabled}
            onChange={(event) => onWarmConnectedPaneLimitChange(normalizeWarmRoomConnectedPaneLimit(event.target.value))}
          />
        </label>
        <p className="settings-flat-note">
          {warmRoomEnabled
            ? t("Visiting a room adds it to the cache. At startup, up to five other rooms are preloaded.")
            : t("Only the active room is mounted while the cache is off.")}
        </p>
        <p className="settings-flat-note">
          {warmRoomEnabled
            ? t("Keeping more rooms ready can use more browser memory.")
            : t("CLI processes continue running on the pane host when you leave a room.")}
        </p>
      </section>

      </SettingsDisclosure>
      <SettingsDisclosure title="Image previews" description="How many uploaded images a CLI pane's preview strip shows at once." scope="Your account" icon={Images}
        help="Sets how many uploaded images a CLI pane's preview strip shows at once; older images move to earlier pages.">
      <section className="agent-settings-card settings-flat-card cli-upload-settings-card" aria-label="CLI photo preview settings">
        <label className="settings-flat-row">
          <SettingsLabel label="Photo previews" help="Images shown at once in a CLI pane's preview strip. Older images move to earlier pages." />
          <input
            className="settings-flat-control"
            type="number"
            min={MIN_CLI_IMAGE_PREVIEW_LIMIT}
            max={MAX_CLI_IMAGE_PREVIEW_LIMIT}
            step={1}
            aria-label="CLI photo preview limit"
            name="cli-image-preview-limit"
            value={cliImagePreviewLimit}
            onChange={(event) => onCliImagePreviewLimitChange(normalizeCliImagePreviewLimit(event.target.value))}
          />
        </label>
      </section>

      </SettingsDisclosure>
      </SettingsSections>
    </div>
  );
}
