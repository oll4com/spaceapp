import { useState, type FormEvent } from "react";
import type { VaultPinMode } from "@space/contracts";
import { api } from "../../api.js";
import type { SpaceApiError, VaultPinStatus, VaultStateResponse } from "../../live-api.js";
import { StepUpConfirm } from "../auth/StepUpConfirm.js";
import { markStepUpResume } from "../auth/step-up-resume.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockChips, DockNotice } from "../dock-kit/DockKit.js";
import { ShieldHalf } from "../ui-theme/app-icons.js";
import { useUiText } from "../ui-language/ui-language.js";
import { pinErrorText, resetPin, setPin, setPinMode } from "./pin-client.js";
import { PinInput, askPin } from "./pin-dialog.js";

const MODES: Array<{ id: VaultPinMode; label: string }> = [{ id: "OFF", label: "Off" }, { id: "SHADOW", label: "Record only" }, { id: "ON", label: "On" }];
const MODE_LINES: Record<VaultPinMode, string> = {
  OFF: "Nothing asks for the PIN.",
  SHADOW: "Nothing asks yet; what would have asked is written in the activity log.",
  ON: "Deleting rooms, sites, databases, folders and logins waits for the PIN."
};

/** The protection PIN's settings: set or change it, its mode, a forgotten one, and what to keep on paper (docs/agents/protection-pin.md).
 *  Locked, it only resets, for who lost the master password and the recovery key too. */
export function ProtectionPin({ vaultState, locked = false }: { vaultState: VaultStateResponse; locked?: boolean }) {
  const t = useUiText();
  const [status, setStatus] = useState<VaultPinStatus | null>(null);
  const [oldPin, setOldPin] = useState("");
  const [pin, setNewPin] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [stepUp, setStepUp] = useState(false);

  const run = async (work: () => Promise<void>, done?: string) => {
    setBusy(true); setNotice(null);
    try { await work(); if (done) setNotice({ tone: "success", text: done }); } catch (error) {
      if ((error as Partial<SpaceApiError>).code === "STEP_UP_REQUIRED") setStepUp(true);
      else setNotice({ tone: "error", text: pinErrorText(error) });
    }
    try { setStatus(await api.vaultPinStatus()); } catch (error) { setStatus(null); setNotice({ tone: "error", text: pinErrorText(error) }); }
    setBusy(false);
  };
  const waiting = Boolean(status?.resetAt && Date.parse(status.resetAt) > Date.now());
  const needsOld = status?.state === "SET" && (!status.resetAt || waiting);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (pin !== again) return setNotice({ tone: "error", text: "The two PINs differ." });
    void run(async () => { await setPin(pin, needsOld ? oldPin : undefined); setOldPin(""); setNewPin(""); setAgain(""); }, "The protection PIN is set.");
  };
  const reset = () => run(async () => { setStepUp(false); await resetPin(false); });
  const changeMode = (mode: VaultPinMode) => {
    if (mode === "ON" && !vaultState.vault?.hasRecovery) return setNotice({ tone: "error", text: "Make a Vault recovery key first, so a lost PIN cannot lock you out." });
    const label = t(MODES.find(({ id }) => id === mode)!.label);
    void askPin({ title: "Change when the PIN is asked", target: `${label}: ${t(MODE_LINES[mode])}`, submit: (typed) => setPinMode(typed, mode) }).then(() => run(async () => undefined));
  };

  return (
    <details className="vault-card vault-form" onToggle={(event) => { if (event.currentTarget.open) void run(async () => undefined); }}>
      <summary><ShieldHalf aria-hidden="true" />{t(locked ? "Lost the recovery key and the PIN too?" : "Protection PIN")}</summary>
      <p>{t("Six digits that a person types here before something is deleted for good. Agents and Nous never see it, and nobody can read it back.")}</p>
      {notice ? <DockNotice tone={notice.tone} onDismiss={() => setNotice(null)}>{t(notice.text)}</DockNotice> : null}
      {status ? <>
        {status.state === "SET" && !locked ? <>
          <DockChips className="vault-segments" label={t("When the PIN is asked")} value={status.mode} options={MODES.map(({ id, label }) => ({ id, label: t(label) }))}
            onChange={(mode) => { if (mode !== status.mode && !busy) changeMode(mode); }} />
          <p>{t(MODE_LINES[status.mode])}</p>
        </> : null}
        {status.state === "LOST" ? <p role="status">{t("The server lost the PIN. Protected actions stay closed until you reset it.")}</p> : null}
        {status.lockedUntil ? <p role="status">{t("Next try after {time}.", { time: formatUserTime(status.lockedUntil, { withDate: true }) })}</p> : null}
        {waiting ? <p role="status">{t("A reset is waiting: a new PIN can be set without the old one from {time}.", { time: formatUserTime(status.resetAt!, { withDate: true }) })}</p> : null}
        {(locked || status.state === "LOST") && (!status.resetAt || waiting) ? null : <form className="vault-form" aria-label={t(needsOld ? "Change the PIN" : "Set the PIN")} onSubmit={save}>
          {needsOld ? <PinInput label={t("Current PIN")} value={oldPin} onChange={setOldPin} /> : null}
          <PinInput label={t("New PIN")} value={pin} onChange={setNewPin} />
          <PinInput label={t("New PIN again")} value={again} onChange={setAgain} />
          <DockButton type="submit" tone="primary" busy={busy} disabled={busy}>{t(needsOld ? "Change the PIN" : "Set the PIN")}</DockButton>
        </form>}
        {stepUp ? <StepUpConfirm dock reason={t("Confirm it is you to reset the PIN.")} google={!("spaceDesktop" in window)}
          beforeGoogle={() => markStepUpResume({ purpose: "vault-pin" })} onConfirmed={reset} onCancel={() => setStepUp(false)} />
          : waiting ? <DockButton disabled={busy} onClick={() => void run(() => resetPin(true), "The reset is cancelled.")}>{t("Cancel the reset")}</DockButton>
          : status.state !== "NOT_SET" && !status.resetAt ? <DockButton tone="ghost" disabled={busy} onClick={() => void reset()}>{t("I forgot it: reset the PIN")}</DockButton> : null}
        <details className="vault-more">
          <summary>{t("If you lose it: keep this on paper")}</summary>
          <ol>
            <li>{t("Vault recovery key: {state}. With it, or the master password, a forgotten PIN is replaced after 24 hours.",
              { state: t(vaultState.vault?.hasRecovery ? "made, keep it on paper" : "missing, make one before you turn the PIN on") })}</li>
            <li>{t("Your sign-in to the server provider's console, and to the place that keeps the backups.")}</li>
            <li>{t("Everything lost: as root on the server run this, then within the hour press reset, here or under Forgot it on the locked Vault. The PIN is replaced after 72 hours.")}
              <pre className="vault-pin-target">{`echo '${JSON.stringify({ ownerUserId: vaultState.ownerUserId, vaultId: vaultState.vault?.vaultId })}' > /etc/space-vault-broker/pin-reset.json`}</pre></li>
          </ol>
          <p>{t("Do not write the PIN on the same paper.")}</p>
        </details>
      </> : null}
    </details>
  );
}
