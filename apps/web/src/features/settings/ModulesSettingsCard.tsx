import { useEffect, useState } from "react";
import { api, type ModulesView } from "../../api.js";
import { DockButton } from "../dock-kit/DockKit.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiText } from "../ui-language/ui-language.js";

type Module = ModulesView["modules"][number];
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** Settings › Modules (SpaceApp Native Phase 6): the desktop and a public install turn modules on and off; elsewhere it shows what SPACE_OPTIONAL_MODULES set. */
export function ModulesSettingsCard() {
  const t = useUiText();
  const [view, setView] = useState<ModulesView | null>(null);
  const [restarting, setRestarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.modules().then((next) => { if (live) setView(next); })
      .catch((cause: unknown) => { if (live) setError(cause instanceof Error ? cause.message : t("Modules could not load. Reopen Settings to try again.")); });
    return () => { live = false; };
  }, [t]);

  async function toggle(module: Module) {
    setError(null);
    try {
      const { modules } = await api.setModule(module.id, !module.enabled);
      setRestarting(module.title);
      // The API restarts with the new routes: wait until it answers with them, then reload so every surface sees them.
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const next = await api.modules().catch(() => null);
        if (next && sameSet(next.modules.filter((one) => one.enabled).map((one) => one.id), modules)) break;
      }
      window.location.reload();
    } catch (cause) {
      setRestarting(null);
      setError(cause instanceof Error ? cause.message : t("The module could not be changed. Try again."));
    }
  }

  async function removeFiles(module: Module) {
    setError(null);
    try {
      await api.removeModuleFiles(module.id);
      setView(await api.modules());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("The module could not be changed. Try again."));
    }
  }

  if (!view) return <section className="agent-settings-card settings-flat-card" aria-label="Modules">{error ? <p role="alert">{error}</p> : <p>{t("Loading…")}</p>}</section>;
  const titles = new Map(view.modules.map((one) => [one.id, one.title]));
  return <section className="agent-settings-card settings-flat-card" aria-label="Modules">
    {view.changeable ? null : <p className="settings-flat-note">{t("SPACE_OPTIONAL_MODULES (optionalModules in the installer's config.json) sets the modules on this server; an administrator changes it and restarts Space.")}</p>}
    {restarting ? <p role="status">{t("Restarting Space with {name} changed… Your CLI panes keep running.", { name: restarting })}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {view.modules.filter((one) => one.available).map((one) => {
      const needs = [...one.dependsOn.map((id) => titles.get(id) ?? id), ...one.services];
      const mb = (bytes: number) => String(Math.ceil(bytes / 1_048_576));
      return <div key={one.id}><SpaceToggle className="settings-flat-row settings-flat-toggle-row" label={one.title} help={one.description} checked={one.enabled}
        detail={[needs.length ? t("Needs: {list}.", { list: needs.join(", ") }) : "", one.downloadBytes ? t("Download: {size} MB.", { size: mb(one.downloadBytes) }) : ""].filter(Boolean).join(" ") || undefined}
        disabled={!view.changeable || restarting !== null} onChange={() => void toggle(one)} />
        {/* Only the module's downloaded binaries go; its data stays (Record Retention). */}
        {!one.enabled && one.downloadedBytes > 0 ? <DockButton disabled={restarting !== null} onClick={() => void removeFiles(one)}>
          {t("Remove downloaded files ({size} MB)", { size: mb(one.downloadedBytes) })}</DockButton> : null}</div>;
    })}
  </section>;
}
