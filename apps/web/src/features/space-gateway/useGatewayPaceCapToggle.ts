import { useCallback, useEffect, useMemo, useState } from "react";
import type { GatewaySettings } from "@space/contracts";
import { api } from "../../api.js";
import { announceGatewaySettings, GATEWAY_SETTINGS_EVENT } from "./gateway-settings-events.js";

/** The Space Gateway pace cap quick toggle (ADMIN): null until the settings are read; the Routing tab's switch is the same setting. */
export function useGatewayPaceCapToggle(enabled: boolean): { on: boolean | null; pending: boolean; toggle: () => void } {
  const [on, setOn] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!enabled) { setOn(null); return undefined; }
    let cancelled = false;
    const read = (settings: GatewaySettings | undefined) => { if (!cancelled && typeof settings?.paceCapEnabled === "boolean") setOn(settings.paceCapEnabled); };
    // A read that fails (no API or runtime yet, as in the compression toggle's own tests) leaves the toggle hidden.
    Promise.resolve().then(() => api.gatewaySettings()).then(read, () => undefined);
    const onChange = (event: Event) => read((event as CustomEvent<GatewaySettings>).detail);
    window.addEventListener(GATEWAY_SETTINGS_EVENT, onChange);
    return () => { cancelled = true; window.removeEventListener(GATEWAY_SETTINGS_EVENT, onChange); };
  }, [enabled]);

  const toggle = useCallback(() => {
    if (pending || on === null) return;
    setPending(true);
    api.updateGatewaySettings({ paceCapEnabled: !on })
      .then((settings) => { setOn(settings.paceCapEnabled); announceGatewaySettings(settings); }, () => undefined)
      .finally(() => setPending(false));
  }, [on, pending]);

  return useMemo(() => ({ on, pending, toggle }), [on, pending, toggle]);
}
