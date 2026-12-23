import { HIDEABLE_CLI_SHORTCUT_IDS, cliShortcutOnThisInstall, PINNED_CLI_SHORTCUT_ID, TRANSCRIPT_CLI_SHORTCUT_ID } from "../osk-keyboard/cli-shortcuts.js";
import { SHORTCUT_ICONS, SHORTCUT_TITLES } from "./CliShortcutsMenu.js";
import { SettingsFold } from "../settings/SettingsLabel.js";
import { useUiText } from "../ui-language/ui-language.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import "./cli-shortcut-visibility.css";

const SHORTCUT_IDS = [PINNED_CLI_SHORTCUT_ID, ...HIDEABLE_CLI_SHORTCUT_IDS];

// Mirrors the two-column menu order so the operator picks shortcuts where they will appear.
export function CliShortcutVisibilitySettings({
  hiddenIds,
  onChange
}: {
  hiddenIds: readonly string[];
  onChange: (hiddenIds: string[]) => void;
}) {
  const t = useUiText();
  const shortcutIds = SHORTCUT_IDS.filter(cliShortcutOnThisInstall);
  const hidden = new Set(hiddenIds);

  return (
    <SettingsFold label="Shortcuts menu" help="Choose which commands the Shortcuts menu lists. Their order is fixed and Continue always comes first."
      state={t("{count} of {total} shown", { count: shortcutIds.filter((id) => !hidden.has(id)).length, total: shortcutIds.length })}>
      <div className="cli-shortcut-visibility-grid" role="group" aria-label="Visible shortcuts">
        {shortcutIds.map((id) => {
          const pinned = id === PINNED_CLI_SHORTCUT_ID;
          const Icon = SHORTCUT_ICONS[id];
          const label = SHORTCUT_TITLES[id] ?? id;
          const note = pinned ? "Always first" : id === TRANSCRIPT_CLI_SHORTCUT_ID ? "Codex, Claude" : null;
          const visible = pinned || !hidden.has(id);
          return (
            <div key={id} className={`cli-shortcut-visibility-item${visible ? "" : " is-hidden"}`} data-shortcut={id}>
              <SpaceToggle
                name={`cli-shortcut-${id}`}
                ariaLabel={label}
                label={<span className="cli-shortcut-visibility-name">{Icon ? <Icon aria-hidden="true" /> : null}<span>{t(label)}</span></span>}
                detail={note ? t(note) : undefined}
                checked={visible}
                disabled={pinned}
                onChange={(next) => {
                  onChange(HIDEABLE_CLI_SHORTCUT_IDS.filter((entry) => (entry === id ? !next : hidden.has(entry))));
                }}
              />
            </div>
          );
        })}
      </div>
      <button type="button" className="cli-shortcut-visibility-reset" disabled={hidden.size === 0} onClick={() => onChange([])}>
        {t("Show all")}
      </button>
    </SettingsFold>
  );
}
