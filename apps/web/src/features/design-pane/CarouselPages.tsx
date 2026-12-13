import type { useUiText } from "../ui-language/ui-language.js";
type Translate = ReturnType<typeof useUiText>;

export interface CarouselPage { id: number; headline: string; subline: string; cta: string }
export function CarouselPages({ pages, selectedId, onChange, onSelect, disabled, t }: { pages: CarouselPage[]; selectedId: number;
  onChange(pages: CarouselPage[]): void; onSelect(id: number): void; disabled: boolean; t: Translate }) {
  const index = Math.max(0, pages.findIndex((page) => page.id === selectedId));
  const selected = pages[index]!;
  function move(offset: number) {
    const next = [...pages];
    [next[index], next[index + offset]] = [next[index + offset]!, next[index]!];
    onChange(next);
  }
  function edit(key: "headline" | "subline" | "cta", value: string) {
    onChange(pages.map((page) => page.id === selected.id ? { ...page, [key]: value } : page));
  }
  return <fieldset className="dz-carousel-pages" disabled={disabled}><legend>{t("Carousel pages")}</legend>
    <ol aria-label={t("Carousel pages")}>{pages.map((page, at) => <li key={page.id}>
      <button type="button" className="jc-button ghost" aria-pressed={page.id === selected.id} onClick={() => onSelect(page.id)}>
        {t("Page {number}", { number: at + 1 })}{page.headline ? ` · ${page.headline}` : ""}
      </button>
    </li>)}</ol>
    <div className="dz-row">
      <button type="button" className="jc-button" onClick={() => { const id = Math.max(...pages.map((page) => page.id)) + 1; onChange([...pages, { id, headline: "", subline: "", cta: "" }]); onSelect(id); }}>{t("Add page")}</button>
      <button type="button" className="jc-button ghost" disabled={pages.length === 1} onClick={() => { const next = pages.filter((page) => page.id !== selected.id); onChange(next); onSelect(next[Math.min(index, next.length - 1)]!.id); }}>{t("Remove page")}</button>
      <button type="button" className="jc-button ghost" disabled={index === 0} onClick={() => move(-1)}>{t("Move page up")}</button>
      <button type="button" className="jc-button ghost" disabled={index === pages.length - 1} onClick={() => move(1)}>{t("Move page down")}</button>
    </div>
    <label className="jc-field"><span>{t("Page headline")}</span><input aria-label={t("Page headline")} value={selected.headline} maxLength={140} onChange={(event) => edit("headline", event.target.value)} /></label>
    <label className="jc-field"><span>{t("Page text")}</span><textarea aria-label={t("Page text")} value={selected.subline} maxLength={280} onChange={(event) => edit("subline", event.target.value)} /></label>
    {index === pages.length - 1 ? <label className="jc-field"><span>{t("Last page call to action")}</span><input aria-label={t("Last page call to action")} value={selected.cta} maxLength={40} onChange={(event) => edit("cta", event.target.value)} /></label> : null}
    <small className="jc-muted">{t("The first page invites a swipe; the last page shows the call to action.")}</small>
  </fieldset>;
}
