import { AlertTriangle, AppIconProvider, CircleAlert, Globe, Mail, Pencil, Settings, Terminal, Trash2 } from "./app-icons.js";
import type { ModernAppearance, ModernIconPack, UiBackground, UiTheme } from "../../ui-theme.js";
import { SettingsLabel } from "../settings/SettingsLabel.js";
import { useUiText } from "../ui-language/ui-language.js";
import "./ui-theme-settings-card.css";

const ICON_PACKS: Array<[ModernIconPack, string]> = [
  ["space", "Space Duotone (default)"],
  ["lucide", "Lucide"],
  ["material-rounded", "Material Rounded"],
  ["motion", "Motion Geometric"],
  ["aurora", "Aurora Neon"]
];
const ICON_PACK_SAMPLES = [Terminal, Globe, Mail, Settings, Pencil, Trash2, AlertTriangle, CircleAlert];
const THEMES: Array<[UiTheme, string]> = [
  ["modern", "Modern"],
  ["codex", "Graphite"],
  ["liquid-glass", "Liquid Glass"],
  ["classic", "Classic"],
  ["motion", "Motion"],
  ["aurora", "Aurora"],
  ["jarvis", "Jarvis"],
  ["aira", "Aira"]
];
/** The first three show at once, the rest under "More themes" (operator 22/12). */
const MAIN_THEMES = 3;
const BACKGROUNDS: Array<[UiBackground, string]> = [
  ["spaceapp", "SpaceApp"],
  ["aurora", "Aurora"],
  ["liquid-glass", "Liquid Glass"],
  ["jarvis", "Jarvis"],
  ["aira", "Aira"],
  ["none", "None"]
];

export function UiThemeSettingsCard({
  currentAppearance,
  currentBackground = "spaceapp",
  currentIconPack,
  currentTheme,
  currentGlassTint = 50,
  onGlassTintChange,
  onChange
}: {
  currentAppearance: ModernAppearance;
  currentBackground?: UiBackground;
  currentIconPack: ModernIconPack;
  currentTheme: UiTheme;
  currentGlassTint?: number;
  onGlassTintChange?: (tint: number) => void;
  onChange: (selection: {
    appearance: ModernAppearance;
    background: UiBackground;
    iconPack: ModernIconPack;
    theme: UiTheme;
  }) => void;
}) {
  const t = useUiText();
  const selectTheme = (theme: UiTheme) => {
    // Aurora is a full set: choosing it also brings its background and icon pack.
    // Liquid Glass, Jarvis and Aira bring their own background (same id) and keep the icon pack.
    onChange(theme === "aurora"
      ? { appearance: currentAppearance, background: "aurora", iconPack: "aurora", theme }
      : theme === "liquid-glass" || theme === "jarvis" || theme === "aira"
        ? { appearance: currentAppearance, background: theme, iconPack: currentIconPack, theme }
        : { appearance: currentAppearance, background: currentBackground, iconPack: currentIconPack, theme });
  };
  const selectBackground = (background: UiBackground) =>
    onChange({ appearance: currentAppearance, background, iconPack: currentIconPack, theme: currentTheme });
  const themePreview = ([theme, label]: [UiTheme, string]) => (
    <button key={theme} type="button" className="ui-theme-preview" aria-pressed={theme === currentTheme}
      onClick={() => { if (theme !== currentTheme) selectTheme(theme); }}>
      <span className="ui-theme-preview-art" data-theme-preview={theme} aria-hidden="true"><i /><i /><i /><i /></span>
      <span>{label}</span>
    </button>
  );
  // A saved theme from "More themes" stays in sight.
  const isMain = ([theme]: [UiTheme, string], index: number) => index < MAIN_THEMES || theme === currentTheme;
  const mainThemes = THEMES.filter(isMain);
  const moreThemes = THEMES.filter((entry, index) => !isMain(entry, index));
  return (
    <section className="agent-settings-card settings-flat-card ui-theme-settings-card" aria-label="Interface appearance">
      <div className="settings-flat-row">
        <SettingsLabel label="Interface theme" help="Choose the overall Space layout. Choosing a theme reloads the app; the previews below show each one first." />
      </div>

      {/* Choosing a theme reloads the app, so every theme is shown here before it is chosen. */}
      <div className="ui-theme-previews" role="group" aria-label="Theme previews">
        {mainThemes.map(themePreview)}
      </div>
      <details className="settings-fold ui-theme-more">
        <summary><strong>{t("More themes")}</strong></summary>
        <div className="ui-theme-previews" role="group" aria-label="More themes">{moreThemes.map(themePreview)}</div>
      </details>

      {currentTheme === "modern" || currentTheme === "liquid-glass" ? (
        <label className="settings-flat-row">
          <SettingsLabel label="Color mode" help="Light, dark or the same as your system. Modern and Liquid Glass support light and dark; Classic, Graphite, Motion, Aurora, Jarvis and Aira use dark colors." />
          <select
            aria-label="Modern color mode"
            name="modern-color-mode"
            value={currentAppearance}
            onChange={(event) => onChange({
              appearance: event.target.value as ModernAppearance,
              background: currentBackground,
              iconPack: currentIconPack,
              theme: currentTheme
            })}
          >
            <option value="system">{t("System")}</option>
            <option value="dark">{t("Dark")}</option>
            <option value="light">{t("Light")}</option>
          </select>
        </label>
      ) : null}

      {currentTheme === "liquid-glass" && onGlassTintChange ? (
        <label className="settings-flat-row">
          <SettingsLabel label="Liquid Glass" help="From clear glass to a tinted material. Changes apply as you slide." />
          <span className="ui-theme-glass-tint">
            <span aria-hidden="true">{t("Clear glass")}</span>
            <input type="range" min={0} max={100} step={1} aria-label="Liquid Glass tint" aria-valuetext={`${currentGlassTint}% tinted`}
              value={currentGlassTint} onChange={(event) => onGlassTintChange(Number(event.target.value))} />
            <span aria-hidden="true">{t("Tinted")}</span>
          </span>
        </label>
      ) : null}

      <div className="settings-flat-row">
        <SettingsLabel label="Icon pack" help="The icons used across Space, in every interface theme. Choosing a pack reloads the app; each row shows its icons first." />
      </div>
      <div className="ui-theme-icon-packs" role="group" aria-label="Icon pack">
        {ICON_PACKS.map(([pack, label]) => (
          <AppIconProvider key={pack} pack={pack}>
            <button type="button" className="ui-theme-preview ui-theme-icon-pack" aria-pressed={pack === currentIconPack} data-icon-pack-preview={pack}
              onClick={() => { if (pack !== currentIconPack) onChange({ appearance: currentAppearance, background: currentBackground, iconPack: pack, theme: currentTheme }); }}>
              <span>{t(label)}</span>
              <span className="ui-theme-icon-samples">{ICON_PACK_SAMPLES.map((Icon, index) => <Icon key={index} aria-hidden="true" />)}</span>
            </button>
          </AppIconProvider>
        ))}
      </div>

      <div className="settings-flat-row">
        <SettingsLabel label="Background" help="The still picture behind the whole app, in dark and light, with any theme. None shows the theme's plain color." />
      </div>

      <div className="ui-theme-previews" role="group" aria-label="Background previews">
        {BACKGROUNDS.map(([background, label]) => (
          <button key={background} type="button" className="ui-theme-preview" aria-pressed={background === currentBackground}
            onClick={() => { if (background !== currentBackground) selectBackground(background); }}>
            <span className="ui-theme-preview-art" data-background-preview={background} aria-hidden="true" />
            <span>{t(label)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
