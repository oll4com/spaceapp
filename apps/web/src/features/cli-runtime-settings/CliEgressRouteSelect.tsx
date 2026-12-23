import { useSyncExternalStore } from "react";
import type { CliEgressRouteId, CliGlobalEgressStatus } from "@space/contracts";
import { useUiText } from "../ui-language/ui-language.js";
import { cliEgressOptions } from "./cli-egress-options.js";

function subscribeMaskChange(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-sensitive-mode"] });
  return () => observer.disconnect();
}

function addressesHidden() {
  return document.documentElement.getAttribute("data-sensitive-mode") === "hidden";
}

export function CliEgressRouteSelect({ egress, disabled, onChange }: {
  egress: CliGlobalEgressStatus | undefined;
  disabled: boolean;
  onChange: (id: CliEgressRouteId) => void;
}) {
  const t = useUiText();
  // Native option popups ignore CSS masking, so private mode removes addresses from their text.
  const hideAddresses = useSyncExternalStore(subscribeMaskChange, addressesHidden, () => true);
  const options = cliEgressOptions(egress, hideAddresses, t);
  return <select
    id="cli-egress-route"
    name="cli-egress-route"
    aria-label={t("VPN route for enabled CLIs")}
    value={egress?.selectedRoute ?? "direct"}
    disabled={disabled}
    onChange={(event) => {
      const option = options.find(({ id }) => id === event.target.value);
      if (option && !option.disabled) onChange(option.id);
    }}
  >
    {options.map(({ id, label, disabled: unavailable }) => <option key={id} value={id} disabled={unavailable}>{label}</option>)}
  </select>;
}
