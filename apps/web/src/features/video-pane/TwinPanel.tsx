import { useEffect, useState } from "react";
import { VIDEO_TWIN_ASPECTS, VIDEO_TWIN_AVATAR_ENGINES, videoTwinEstimate, type Pane, type VideoJob, type VideoPaneMetadata, type VideoTwinCreate } from "@space/contracts";
import { api } from "../../api.js";
import type { Translate } from "./RequestsTab.js";

/**
 * The AI twin tab (plan clipboard:fw0GHvjEV5z_ step 8): a script becomes an MP4 in the owner's ElevenLabs voice and HeyGen look, in the Library.
 * It spends money, so "Make video" only asks; the second click ("Yes, make it") starts it.
 * Not built: Listen (a TTS preview route; ElevenLabs's key has no text_to_speech yet) and a language picker (the model detects it).
 */
export function TwinPanel({ pane, settings, busy, t, onPatch, onDone }: {
  pane: Pane;
  settings: VideoPaneMetadata["settings"];
  busy: boolean;
  t: Translate;
  onPatch(twin: VideoPaneMetadata["settings"]["twin"]): void;
  /** The job finished: the Library has a new video. */
  onDone?(): void;
}) {
  const twin = settings.twin;
  const [voice, setVoice] = useState(twin.voice ?? "");
  const [look, setLook] = useState(twin.avatarId ?? "");
  const [text, setText] = useState("");
  const [aspect, setAspect] = useState<VideoTwinCreate["aspect"]>("16:9");
  const [job, setJob] = useState<VideoJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const running = job?.status === "QUEUED" || job?.status === "RUNNING";
  const estimate = videoTwinEstimate(text, twin.avatarEngine);
  const ready = Boolean(twin.voice && twin.avatarId);
  const fail = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause));

  useEffect(() => {
    if (!job || !running) return;
    const timer = setTimeout(() => { api.videoJob(pane.id, job.id).then((next) => setJob(next.job)).catch(fail); }, 5000);
    return () => clearTimeout(timer);
  }, [job, running, pane.id]);
  useEffect(() => { if (job?.status === "DONE") onDone?.(); }, [job?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (next: Partial<typeof twin>) => onPatch({ ...twin, ...next });
  // A changed script or shape changes the price the owner was shown, so the question is asked again.
  const edit = (apply: () => void) => { setConfirming(false); apply(); };
  async function make() {
    setError(null);
    setConfirming(false);
    try { setJob((await api.videoTwin(pane.id, { text: text.trim(), aspect })).job); } catch (cause) { fail(cause); }
  }

  return (
    <div className="jc-form" role="tabpanel" id="jc-panel-twin" aria-labelledby="jc-tab-twin">
      <label className="jc-field"><span>{t("Script")}</span>
        <textarea value={text} maxLength={5000} rows={8} disabled={running} onChange={(event) => edit(() => setText(event.target.value))} /></label>
      <label className="jc-field"><span>{t("Shape")}</span>
        <select value={aspect} disabled={running} onChange={(event) => edit(() => setAspect(event.target.value as VideoTwinCreate["aspect"]))}>
          {VIDEO_TWIN_ASPECTS.map((shape) => <option key={shape} value={shape}>{shape}</option>)}
        </select></label>
      <p className="jc-muted" role="status">{t("About {seconds} s, about ${usd} (HeyGen and ElevenLabs list prices).", { seconds: estimate.seconds, usd: estimate.usd.toFixed(2) })}</p>
      {confirming ? (
        <div role="alertdialog" aria-label={t("Confirm the AI twin video")} className="jc-form">
          <p role="alert">{t("This spends about ${usd} of HeyGen and ElevenLabs credit. Make the video?", { usd: estimate.usd.toFixed(2) })}</p>
          <div className="vd-row">
            <button type="button" className="jc-button" onClick={() => void make()}>{t("Yes, make it")}</button>
            <button type="button" className="jc-button" onClick={() => setConfirming(false)}>{t("Cancel")}</button>
          </div>
        </div>
      ) : (
        <button type="button" className="jc-button" disabled={!ready || !text.trim() || running || busy} onClick={() => setConfirming(true)}>{running ? t("Making the video…") : t("Make video")}</button>
      )}
      {!ready ? <p className="jc-muted">{t("Set the voice id and the look id first.")}</p> : null}
      {running ? <p className="jc-muted" role="status">{job?.message || t("Started: the video appears in the Library when it is ready.")}</p> : null}
      {job?.status === "DONE" ? <p role="status">{t("Done: the video is in the Library.")}</p> : null}
      {job?.status === "FAILED" || error ? <p role="alert">{job?.error ?? error}</p> : null}

      <details open={!ready}>
        <summary>{t("Voice and look")}</summary>
        <label className="jc-field"><span>{t("ElevenLabs voice id")}</span>
          <input value={voice} maxLength={20} disabled={busy} aria-label={t("ElevenLabs voice id")} onChange={(event) => setVoice(event.target.value.trim())}
            onBlur={() => { if (voice !== (twin.voice ?? "") && (!voice || /^[A-Za-z0-9]{20}$/.test(voice))) save({ voice: voice || null }); }} />
          <small className="jc-muted">{t("Your Professional Voice Clone in ElevenLabs (20 letters and digits).")}</small></label>
        <label className="jc-field"><span>{t("HeyGen look id")}</span>
          <input value={look} maxLength={64} disabled={busy} aria-label={t("HeyGen look id")} onChange={(event) => setLook(event.target.value.trim())}
            onBlur={() => { if (look !== (twin.avatarId ?? "") && (!look || /^[\w-]{1,64}$/.test(look))) save({ avatarId: look || null }); }} />
          <small className="jc-muted">{t("Your private Digital Twin look in HeyGen.")}</small></label>
        <label className="jc-field"><span>{t("Avatar engine")}</span>
          <select value={twin.avatarEngine} disabled={busy} onChange={(event) => edit(() => save({ avatarEngine: event.target.value as typeof twin.avatarEngine }))}>
            {VIDEO_TWIN_AVATAR_ENGINES.map((engine) => <option key={engine} value={engine}>{engine}</option>)}
          </select></label>
      </details>
    </div>
  );
}
