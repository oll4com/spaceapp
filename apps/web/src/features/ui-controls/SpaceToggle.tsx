import { useRef, type ReactNode } from "react";
import { mergeProps, useFocusRing, useSwitch } from "react-aria";
import { useToggleState } from "react-stately";
import { InfoTip } from "./InfoTip.js";
import { uiText, useUiLanguage, useUiText } from "../ui-language/ui-language.js";
import "./space-toggle.css";

export type SpaceToggleProps = {
  checked: boolean;
  label: ReactNode;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
  className?: string;
  /** Switch and label only: no "Enabled/Disabled" state text (dense bars). */
  compact?: boolean;
  detail?: ReactNode;
  /** English help behind an ⓘ beside the label (Settings rows); it, the label and the detail show in the interface language. */
  help?: string;
  disabled?: boolean;
  id?: string;
  name?: string;
  required?: boolean;
  title?: string;
};

export function SpaceToggle({
  ariaLabel,
  checked,
  className,
  compact = false,
  detail,
  disabled = false,
  help,
  id,
  label,
  name,
  onChange,
  required = false,
  title
}: SpaceToggleProps) {
  const classes = ["space-toggle", compact ? "space-toggle-compact" : null, className].filter(Boolean).join(" ");
  // Only a switch with help reads the interface language, so switches outside Settings load no user settings.
  const language = useUiLanguage(Boolean(help));
  const shown = (text: ReactNode) => help && typeof text === "string" ? uiText(language, text) : text;
  const shownLabel = shown(label);
  const accessibleLabel = ariaLabel ?? (typeof shownLabel === "string" ? shownLabel : undefined);
  // React Aria (plan clipboard:uY7PO19Wt0Ke): switch semantics, press and keyboard handling, and a keyboard-only focus ring.
  const ref = useRef<HTMLInputElement>(null);
  const state = useToggleState({ isSelected: checked, onChange: (next) => { if (!disabled) onChange(next); } });
  const { inputProps } = useSwitch({ "aria-label": accessibleLabel, isDisabled: disabled, isRequired: required, id, name, children: shownLabel }, state, ref);
  const { focusProps, isFocusVisible } = useFocusRing();

  return (
    <label className={classes} data-disabled={disabled ? "true" : undefined} data-focus-visible={isFocusVisible ? "true" : undefined} title={title}>
      <input {...mergeProps(inputProps, focusProps)} ref={ref} required={required} />
      <span className="space-toggle-copy">
        <span className="space-toggle-label">{shownLabel}{help ? <ToggleHelp help={help} label={accessibleLabel ?? ""} /> : null}</span>
        {detail ? <small>{shown(detail)}</small> : null}
      </span>
      <span className="space-toggle-control" aria-hidden="true">
        <span className="space-toggle-track"><span className="space-toggle-thumb" /></span>
        {compact ? null : <span className="space-toggle-state">{shown(checked ? "Enabled" : "Disabled")}</span>}
      </span>
    </label>
  );
}

function ToggleHelp({ help, label }: { help: string; label: string }) {
  const t = useUiText();
  return <InfoTip text={t(help)} label={t("About {label}", { label })} />;
}
