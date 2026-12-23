import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LIVE_AUDIO_PROVIDERS, fishModelParts, inferProviderFromModel } from "@space/contracts";
import { Check, Copy, X } from "../ui-theme/app-icons.js";
import { useUiText } from "../ui-language/ui-language.js";
import type { LevelStore } from "./live-level.js";
import { useLiveCoordinator, useLiveSessionState } from "./LiveSessionProvider.js";
import { type LiveSessionStats, formatBytes, getLiveSessionStats, subscribeLiveSessionStats } from "./live-stats.js";
import { LIVE_STATUS_LABELS } from "./useLiveRail.js";

const formatMs = (ms?: number) => ms == null ? "—" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
const formatDuration = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

/** Who hears, thinks and speaks: one model on a speech-to-speech provider, three on a cascade such as Fish Audio. */
function voiceSteps(stats: LiveSessionStats) {
  const descriptor = LIVE_AUDIO_PROVIDERS[inferProviderFromModel(stats.model)];
  const entry = descriptor.models.find((model) => model.id === stats.model);
  const voice = descriptor.voices.find((item) => item.id === stats.voice)?.label ?? stats.voice ?? "";
  if (entry?.nativeAudio !== false) return { provider: descriptor.displayName, steps: [
    { label: "Hears and speaks", value: entry?.label ?? stats.model, detail: voice },
    ...(stats.delegatedModel ? [{ label: "Tasks", value: stats.delegatedModel, detail: stats.delegatedReasoningEffort ?? "" }] : [])
  ] };
  const fish = fishModelParts(stats.model);
  return { provider: descriptor.displayName, steps: [
    ...(fish ? [{ label: "Hears", value: fish.asr, detail: "" }] : []),
    { label: "Thinks", value: stats.answerModel ?? "—", detail: stats.answerModel ? formatMs(stats.answerMs) : "" },
    { label: "Speaks", value: fish?.tts ?? entry.label, detail: voice }
  ] };
}

const noSubscribe = () => () => {};
function Meter({ label, store, note }: { label: string; store?: LevelStore; note?: string }) {
  const level = useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.getSnapshot ?? (() => 0));
  return <div className="live-stats-meter"><small>{label}</small><div><div style={{ width: `${level}%` }} /></div><small>{note}</small></div>;
}

export function LiveStatsWindow({ onClose, position, onPositionChange }: {
  onClose: () => void;
  position: { left: number; top: number };
  onPositionChange: (position: { left: number; top: number }) => void;
}) {
  const t = useUiText();
  const coordinator = useLiveCoordinator();
  const live = useLiveSessionState();
  const [stats, setStats] = useState(getLiveSessionStats);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now);
  const dragRef = useRef<{ offsetX: number; offsetY: number; width: number; height: number } | null>(null);
  const { provider, steps } = voiceSteps(stats);
  const replies = stats.replyMs;
  const slowest = Math.max(...replies);
  const duration = stats.sessionActive && stats.sessionStartedAt ? formatDuration(Math.max(0, Math.floor((now - stats.sessionStartedAt) / 1000))) : null;
  const status = live?.enabled ? LIVE_STATUS_LABELS[live.status] : stats.sessionActive ? "Active" : "Disconnected";

  useEffect(() => subscribeLiveSessionStats(setStats), []);
  useEffect(() => {
    if (!stats.sessionActive) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [stats.sessionActive]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!dragRef.current) return;
      const { width, height, offsetX, offsetY } = dragRef.current;
      onPositionChange({
        left: Math.max(8, Math.min(window.innerWidth - width - 8, event.clientX - offsetX)),
        top: Math.max(8, Math.min(window.innerHeight - height - 8, event.clientY - offsetY))
      });
    };
    const end = () => { dragRef.current = null; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
  }, [onPositionChange]);

  const copyReport = async () => {
    // Named fields only: the stats also hold prompts, pane titles and tool output.
    const report = {
      timestamp: new Date().toISOString(), status, provider, model: stats.model, voice: stats.voice, language: stats.language,
      answerModel: stats.answerModel, answerMs: stats.answerMs, delegatedModel: stats.delegatedModel, reasoningEffort: stats.delegatedReasoningEffort,
      webSearch: stats.webSearch, toolsCount: stats.toolsCount, duration, connectMs: stats.connectMs, replyMs: replies,
      connectionState: stats.connectionState, iceConnectionState: stats.iceConnectionState, dataChannelState: stats.dataChannelState,
      roundTripTimeMs: stats.roundTripTimeMs, jitterMs: stats.jitterMs, packetsLost: stats.packetsLost,
      bytesSent: stats.bytesSent, packetsSent: stats.packetsSent, bytesReceived: stats.bytesReceived, packetsReceived: stats.packetsReceived,
      eventsSent: stats.eventsSentCount, eventsReceived: stats.eventsReceivedCount, lastEventSent: stats.lastEventSent, lastEventReceived: stats.lastEventReceived,
      error: live?.error ?? stats.lastError
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard denied: the button just does not show "copied" */ }
  };

  const error = live?.error ?? stats.lastError;
  const rows: Array<[string, string]> = [
    ["Provider", provider],
    ["Language", stats.language === "el" ? t("Greek only") : t("Auto")],
    ...(stats.sessionActive ? [["Tools", String(stats.toolsCount)] as [string, string]] : []),
    // Only a WebRTC provider measures the network; the others go through Space's own socket.
    ...(stats.roundTripTimeMs != null ? [["Network delay", formatMs(stats.roundTripTimeMs)] as [string, string]] : []),
    ...(stats.jitterMs != null ? [["Jitter", `${stats.jitterMs.toFixed(1)} ms`] as [string, string]] : []),
    ...(stats.packetsReceived ? [
      ["Lost packets", `${stats.packetsLost} / ${stats.packetsReceived + stats.packetsLost}`] as [string, string],
      ["Audio sent / received", `${formatBytes(stats.bytesSent)} / ${formatBytes(stats.bytesReceived)}`] as [string, string]
    ] : [])
  ];

  return (
    <section className="live-rail-stats-window" aria-label={t("Live statistics")} style={position}>
      <header onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        const rect = event.currentTarget.parentElement!.getBoundingClientRect();
        dragRef.current = { offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, width: rect.width, height: rect.height };
      }}>
        <div><strong>{t("Live statistics")}</strong><small>{t(status)}{duration ? ` · ${duration}` : ""}</small></div>
        <button type="button" aria-label={copied ? t("Copied") : t("Copy report")} title={t("Copy report")} onClick={() => void copyReport()}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </button>
        <button type="button" aria-label={t("Close")} title={t("Close")} onClick={onClose}><X aria-hidden="true" /></button>
      </header>
      <div className="live-rail-stats-body">
        {error ? <p role="alert">{t(error)}</p> : null}
        <ol className="live-stats-steps">
          {steps.map((step) => <li key={step.label}><small>{t(step.label)}</small><strong>{step.value}</strong>{step.detail ? <small>{step.detail}</small> : null}</li>)}
        </ol>
        <section aria-label={t("Response times")}>
          <dl className="live-stats-tiles">
            <div><dt>{t("Last reply")}</dt><dd>{formatMs(replies.at(-1))}</dd></div>
            <div><dt>{t("Average reply")}</dt><dd>{formatMs(replies.length ? replies.reduce((sum, ms) => sum + ms, 0) / replies.length : undefined)}</dd></div>
            <div><dt>{t("Connection")}</dt><dd>{formatMs(stats.connectMs)}</dd></div>
          </dl>
          {replies.length > 1 ? (
            <div className="live-stats-replies" role="img" aria-label={t("Time of each reply: {times}", { times: replies.map(formatMs).join(", ") })}>
              {replies.map((ms, index) => <span key={index} title={formatMs(ms)} style={{ height: `${ms / slowest * 100}%` }} />)}
            </div>
          ) : null}
        </section>
        <section aria-label={t("Sound")}>
          <Meter label={t("Microphone")} store={coordinator?.levels.mic} note={live?.muted ? t("Muted") : live?.micSilent ? t("No sound") : undefined} />
          <Meter label={t("Assistant")} store={live?.status === "speaking" ? coordinator?.levels.voice : undefined} />
        </section>
        <dl className="live-stats-rows">
          {rows.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}
        </dl>
      </div>
    </section>
  );
}
