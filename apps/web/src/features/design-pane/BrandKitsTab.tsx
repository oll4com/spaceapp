import { useState } from "react";
import { DESIGN_FONTS, designBrandKitContrastIssues, designBrandKitFontsSchema, SPACEAPP_BRAND_KIT, type DesignBrandKit, type DesignBrandKitInput, type DesignFont, type Pane } from "@space/contracts";
import { api } from "../../api.js";
import { Plus, Trash2 } from "../ui-theme/app-icons.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

const COLOR_ROLES = ["background", "surface", "text", "primary", "accent"] as const;
const COLOR_LABELS: Record<(typeof COLOR_ROLES)[number], string> = { background: "Background", surface: "Surface", text: "Text", primary: "Primary", accent: "Accent" };
const draftOf = (kit?: DesignBrandKit): DesignBrandKitInput => ({
  name: kit?.name ?? "", colors: { ...(kit?.colors ?? SPACEAPP_BRAND_KIT.colors) }, fonts: designBrandKitFontsSchema.parse(kit?.fonts ?? SPACEAPP_BRAND_KIT.fonts), logos: kit?.builtIn ? [] : [...(kit?.logos ?? [])], voice: kit?.voice ?? null
});
// Each sample loads its font file from the API only when shown, under a name that never clashes with the app's own fonts.
const FONT_FACES = DESIGN_FONTS.map((font) => `@font-face{font-family:"Design ${font.family}";src:url(/api/design/fonts/${font.file});font-weight:100 900}`).join("");
const FONT_SAMPLE = "Γειά σου κόσμε · Hello world 0123";

function FontField({ label, value, onChange }: { label: string; value: DesignFont["family"]; onChange(family: DesignFont["family"]): void }) {
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <label className="jc-field"><span>{label}</span>
        <select value={value} onChange={(event) => onChange(event.target.value as DesignFont["family"])}>
          {DESIGN_FONTS.map((font) => <option key={font.family} value={font.family}>{font.family}</option>)}
        </select></label>
      <span aria-hidden="true" data-font-sample={value} style={{ fontFamily: `"Design ${value}", sans-serif`, fontSize: "1.15em" }}>{FONT_SAMPLE}</span>
    </div>
  );
}

/** Brand kits: the built-in SpaceApp kit, and the operator's own (colours, fonts, logos uploaded to this room's Media, voice). */
export function BrandKitsTab({ pane, brandKits, onChanged }: { pane: Pane; brandKits: DesignBrandKit[]; onChanged(): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<DesignBrandKitInput>(draftOf());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Brand kit from a website (stage 11): the designer reads the page, never the API; its kit comes back as a draft to review.
  const [site, setSite] = useState<{ url: string; rights: boolean } | null>(null);
  const reviewing = brandKits.find((kit) => kit.id === editing)?.draft === true;
  const start = (kit?: DesignBrandKit) => { setEditing(kit ? kit.id : "new"); setDraft(draftOf(kit)); setMessage(null); setSite(null); };
  async function save(accept = false) {
    if (busy || !draft.name.trim()) return;
    setBusy(true);
    try {
      if (editing === "new") await api.createDesignBrandKit({ ...draft, name: draft.name.trim() });
      else if (editing) await api.updateDesignBrandKit(editing, { ...draft, name: draft.name.trim(), ...(accept ? { draft: false } : {}) });
      setEditing(null);
      setMessage(t(accept ? "Brand kit accepted." : "Brand kit saved."));
      onChanged();
    } catch (error) { setMessage(error instanceof Error ? error.message : t("The brand kit could not be saved.")); }
    finally { setBusy(false); }
  }
  async function uploadLogo(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      const { artifacts } = await api.uploadImages({ roomId: pane.roomId, paneId: pane.id, source: "USER_UPLOAD", files: [...files].slice(0, 1) });
      setDraft((current) => ({ ...current, logos: [...current.logos, ...artifacts.map((artifact) => artifact.id)].slice(0, 4) }));
    } catch (error) { setMessage(error instanceof Error ? error.message : t("The logo could not be uploaded.")); }
    finally { setBusy(false); }
  }
  const siteUrlValid = (url: string) => { try { return ["http:", "https:"].includes(new URL(url).protocol); } catch { return false; } };
  async function askFromSite() {
    if (busy || !site || !site.rights || !siteUrlValid(site.url.trim())) return;
    setBusy(true);
    try {
      await api.createDesignRequest(pane.id, { brief: `Draft a brand kit from ${site.url.trim()} (the operator owns this brand or may use it).`, purpose: "BRAND_KIT", brandRights: true });
      setSite(null);
      setMessage(t("The designer reads the website and brings a draft brand kit back here for your review."));
      onChanged();
    } catch (error) { setMessage(error instanceof Error ? error.message : t("The request could not be sent.")); }
    finally { setBusy(false); }
  }
  async function remove(kit: DesignBrandKit) {
    try { await api.deleteDesignBrandKit(kit.id); setMessage(t("{name} deleted.", { name: kit.name })); onChanged(); }
    catch (error) { setMessage(error instanceof Error ? error.message : t("The brand kit could not be deleted.")); }
  }
  return (
    <div className="dz-brand-kits" role="tabpanel" id="jc-panel-brand-kits" aria-labelledby="jc-tab-brand-kits">
      <ul className="jc-list" aria-label={t("Brand kits")}>
        {brandKits.map((kit) => (
          <li key={kit.id} className="jc-card dz-kit">
            <div className="jc-row">
              <strong>{kit.name}</strong>
              {kit.builtIn ? <span className="jc-pill">{t("Built in")}</span> : (
                <span className="dz-library-actions">
                  {kit.draft ? <span className="jc-pill">{t("Draft")}</span> : null}
                  <button type="button" className="jc-button ghost" onClick={() => start(kit)}>{kit.draft ? t("Review draft") : t("Edit")}</button>
                  <button type="button" className="jc-icon-button" aria-label={t("Delete {name}", { name: kit.name })} title={t("Delete")} onClick={() => void remove(kit)}><Trash2 aria-hidden="true" /></button>
                </span>
              )}
            </div>
            <div className="dz-swatches" aria-label={t("{name} colours", { name: kit.name })}>
              {COLOR_ROLES.map((role) => <span key={role} className="dz-swatch" style={{ background: kit.colors[role] }} title={`${t(COLOR_LABELS[role])} ${kit.colors[role]}`} />)}
              <span className="jc-row-meta">{kit.fonts.heading} / {kit.fonts.body} · {t(kit.logos.length === 1 ? "{count} logo" : "{count} logos", { count: kit.logos.length })}</span>
            </div>
          </li>
        ))}
      </ul>
      {editing ? (
        <form className="jc-form dz-kit-form" onSubmit={(event) => { event.preventDefault(); void save(); }} aria-label={editing === "new" ? t("New brand kit") : t("Edit brand kit")}>
          <label className="jc-field"><span>{t("Name")}</span><input value={draft.name} maxLength={80} required onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <div className="dz-row">
            {COLOR_ROLES.map((role) => (
              <label key={role} className="jc-field"><span>{t(COLOR_LABELS[role])}</span>
                <input type="color" value={draft.colors[role]} aria-label={t("{color} colour", { color: t(COLOR_LABELS[role]) })} onChange={(event) => setDraft({ ...draft, colors: { ...draft.colors, [role]: event.target.value.toUpperCase() } })} /></label>
            ))}
          </div>
          <div className="dz-row">
            <style>{FONT_FACES}</style>
            <FontField label={t("Heading font")} value={draft.fonts.heading} onChange={(heading) => setDraft({ ...draft, fonts: { ...draft.fonts, heading } })} />
            <FontField label={t("Body font")} value={draft.fonts.body} onChange={(body) => setDraft({ ...draft, fonts: { ...draft.fonts, body } })} />
          </div>
          <label className="jc-field"><span>{t("Logo (PNG, JPEG or WebP, {count}/4)", { count: draft.logos.length })}</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy || draft.logos.length >= 4} onChange={(event) => void uploadLogo(event.target.files)} /></label>
          {draft.logos.length ? <button type="button" className="jc-button ghost" onClick={() => setDraft({ ...draft, logos: [] })}>{t("Remove logos")}</button> : null}
          {reviewing ? (
            <div role="note" aria-label={t("Draft from a website")}>
              <p className="jc-muted">{t("The designer read these off a website and may have got some wrong: check each before you accept the kit.")}</p>
              {designBrandKitContrastIssues(draft.colors).map((issue) => (
                <p key={`${issue.foreground}-${issue.background}`} className="jc-message">{t("Low contrast: {foreground} on {background} is {contrast}:1 (needs {required}:1).",
                  { foreground: t(COLOR_LABELS[issue.foreground]), background: t(COLOR_LABELS[issue.background]), contrast: issue.contrast, required: issue.required })}</p>
              ))}
            </div>
          ) : null}
          <label className="jc-field"><span>{t("Voice")}</span><textarea rows={2} maxLength={1000} value={draft.voice ?? ""} placeholder={t("How the brand speaks")} onChange={(event) => setDraft({ ...draft, voice: event.target.value || null })} /></label>
          <div className="jc-actions">
            {reviewing ? <button type="button" className="jc-button primary" disabled={busy || !draft.name.trim()} onClick={() => void save(true)}>{t("Accept brand kit")}</button> : null}
            <button type="submit" className={reviewing ? "jc-button" : "jc-button primary"} disabled={busy || !draft.name.trim()}>{reviewing ? t("Save draft") : t("Save brand kit")}</button>
            <button type="button" className="jc-button ghost" onClick={() => setEditing(null)}>{t("Cancel")}</button>
          </div>
        </form>
      ) : site ? (
        <form className="jc-form" aria-label={t("Brand kit from a website")} onSubmit={(event) => { event.preventDefault(); void askFromSite(); }}>
          <label className="jc-field"><span>{t("Website address")}</span>
            <input type="url" required maxLength={2000} placeholder="https://" value={site.url} onChange={(event) => setSite({ ...site, url: event.target.value })} /></label>
          <SpaceToggle label={t("I own this brand or may use it")} checked={site.rights} required onChange={(rights) => setSite({ ...site, rights })} />
          <div className="jc-actions">
            <button type="submit" className="jc-button primary" disabled={busy || !site.rights || !siteUrlValid(site.url.trim())}>{t("Ask the designer")}</button>
            <button type="button" className="jc-button ghost" onClick={() => setSite(null)}>{t("Cancel")}</button>
          </div>
        </form>
      ) : (
        <div className="jc-actions">
          <button type="button" className="jc-button" onClick={() => start()}><Plus aria-hidden="true" /> {t("Add brand kit")}</button>
          <button type="button" className="jc-button ghost" onClick={() => { setEditing(null); setMessage(null); setSite({ url: "", rights: false }); }}>{t("From a website…")}</button>
        </div>
      )}
      {message ? <p className="jc-message" role="status">{message}</p> : null}
    </div>
  );
}
