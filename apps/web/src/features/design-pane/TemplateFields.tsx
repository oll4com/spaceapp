import { DESIGN_FEATURE_LAYOUT_MAX, type DesignTemplateId } from "@space/contracts";
import type { useUiText } from "../ui-language/ui-language.js";

type Translate = ReturnType<typeof useUiText>;

const FIELDS: Partial<Record<DesignTemplateId, Array<[string, string, number]>>> = {
  "stat-card": [["statistic", "Number", 32], ["label", "Statistic label", 140], ["source", "Source", 140]],
  "feature-list": [["features", "Features, one per line", 704]],
  comparison: [["beforeTitle", "Before heading", 60], ["before", "Before", 280], ["afterTitle", "After heading", 60], ["after", "After", 280]],
  testimonial: [["quote", "Quote", 400], ["author", "Name", 80], ["role", "Role", 100]],
  event: [["date", "Date and time", 100], ["location", "Place or link", 140]],
  "quote-card": [["quote", "Quote", 400], ["author", "Name", 80]],
  "release-announcement": [["version", "Version", 24], ["url", "URL", 80]],
  "wide-banner": [["url", "URL", 80]]
};

export function extraTemplateParams(fields: Record<string, string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value.trim()).map(([key, value]) =>
    [key, key === "features" ? value.split("\n").map((point) => point.trim()).filter(Boolean) : value.trim()]));
}

export function TemplateFields({ templateId, values, onChange, disabled, t }: { templateId: DesignTemplateId; values: Record<string, string>;
  onChange(values: Record<string, string>): void; disabled: boolean; t: Translate }) {
  return <>{(FIELDS[templateId] ?? []).map(([key, label, max]) => <label className="jc-field" key={key}><span>{t(label)}</span>
    <textarea value={values[key] ?? ""} maxLength={max} rows={key === "features" ? 5 : 2} aria-label={t(label)} disabled={disabled}
      onChange={(event) => onChange({ ...values, [key]: event.target.value })} />
    {key === "features" ? <small className="jc-muted">{t("Up to {count} points per page. Use a carousel for more.", { count: DESIGN_FEATURE_LAYOUT_MAX })}</small> : null}
  </label>)}</>;
}
