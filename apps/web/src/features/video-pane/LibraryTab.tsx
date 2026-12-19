import { useMemo, useState } from "react";
import { VIDEO_ASSET_KINDS, type VideoAsset, type VideoAssetKind } from "@space/contracts";
import { api } from "../../api.js";
import { FileInfoDialog } from "../file-info/FileInfoDialog.js";
import { AgentFiles, Download, Film, Info, Trash2 } from "../ui-theme/app-icons.js";
import { AssetMedia, deleteVideoFile, formatDuration, metaLine, saveToAgentFiles, videoAssetFileName } from "./StudioView.js";
import type { Translate } from "./RequestsTab.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

const KIND_LABELS: Record<VideoAssetKind, string> = { OUTPUT: "Outputs", UPLOAD: "Uploads", RECORDING: "Recordings", NARRATION: "Narration", MUSIC: "Music" };
const KIND_ONE: Record<VideoAssetKind, string> = { OUTPUT: "Output", UPLOAD: "Upload", RECORDING: "Recording", NARRATION: "Narration", MUSIC: "Music" };

/** The library: every asset (a pinned Media artifact) by kind, with a frame or a player, Details, Download, Save to Agent Files and Delete. */
export function LibraryTab({ paneId, assets, onChanged }: { paneId: string; assets: VideoAsset[]; onChanged(): void }) {
  const language = useUiLanguage();
  const t: Translate = (text, vars) => uiText(language, text, vars);
  const [kind, setKind] = useState<VideoAssetKind | "">("");
  const [message, setMessage] = useState<string | null>(null);
  const [details, setDetails] = useState<VideoAsset | null>(null);
  const [playing, setPlaying] = useState<ReadonlySet<string>>(() => new Set());
  const shown = useMemo(() => assets.filter((asset) => !kind || asset.kind === kind), [assets, kind]);
  async function act(action: () => Promise<string>) {
    setMessage(null);
    try { setMessage(await action()); onChanged(); }
    catch (error) { setMessage(error instanceof Error ? error.message : t("The file could not be changed.")); }
  }
  return (
    <div className="vd-library" role="tabpanel" id="jc-panel-library" aria-labelledby="jc-tab-library">
      <label className="jc-field"><span>{t("Kind")}</span>
        <select value={kind} aria-label={t("Filter by kind")} onChange={(event) => setKind(event.target.value as VideoAssetKind | "")}>
          <option value="">{t("All")}</option>
          {VIDEO_ASSET_KINDS.map((id) => <option key={id} value={id}>{t(KIND_LABELS[id])}</option>)}
        </select></label>
      {message ? <p className="jc-message" role="status">{message}</p> : null}
      {shown.length ? (
        <ul className="vd-library-grid" aria-label={t("Library files")}>
          {shown.map((asset) => {
            const label = asset.label ?? (metaLine(asset, t) || t(KIND_ONE[asset.kind]));
            return (
              <li key={asset.id} className="jc-card vd-library-item">
                {asset.mimeType.startsWith("video/") ? (
                  <span className="vd-tile-thumb">
                    {/* The poster; with none, the file loads only when asked (CHECK3 18/12: every tile's <video> pulled the files into the tab). */}
                    {asset.thumbnailArtifactId ? <img src={api.artifactFileUrl(asset.thumbnailArtifactId)} alt="" loading="lazy" />
                      : playing.has(asset.id) ? <video src={api.artifactFileUrl(asset.artifactId)} controls autoPlay playsInline aria-label={label} />
                      : <button type="button" className="vd-tile-play" aria-label={t("Play {name}", { name: label })} title={t("Play {name}", { name: label })}
                          onClick={() => setPlaying((current) => new Set(current).add(asset.id))}><Film aria-hidden="true" /></button>}
                    {asset.durationSec && asset.durationSec >= 0.5 ? <span className="vd-tile-time">{formatDuration(asset.durationSec)}</span> : null}
                  </span>
                ) : <AssetMedia artifactId={asset.artifactId} mimeType={asset.mimeType} label={label} />}
                <strong className="vd-library-title" title={label}>{label}</strong>
                <span className="jc-row-meta">{t(KIND_ONE[asset.kind])}{metaLine(asset, t) && metaLine(asset, t) !== label ? ` · ${metaLine(asset, t)}` : ""}</span>
                {asset.credits ? <p className="vd-credits">{t("Credits: {credits}", { credits: asset.credits })}</p> : null}
                <span className="vd-output-actions">
                  <button type="button" className="jc-icon-button" aria-label={t("Details")} title={t("Details: what it shows, who made it, its metadata")} onClick={() => setDetails(asset)}><Info aria-hidden="true" /></button>
                  <a className="jc-icon-button" href={api.artifactFileUrl(asset.artifactId)} download={videoAssetFileName(asset)} aria-label={t("Download")} title={t("Download")}><Download aria-hidden="true" /></a>
                  <button type="button" className="jc-icon-button" aria-label={t("Save to Agent Files")} title={t("Save to Agent Files › Media / Video")} onClick={() => void act(() => saveToAgentFiles(paneId, asset.artifactId, t))}><AgentFiles aria-hidden="true" /></button>
                  <button type="button" className="jc-icon-button danger" aria-label={t("Delete")} title={t("Delete for good")}
                    onClick={() => { if (window.confirm(t("Delete “{label}” for good?", { label }))) void act(() => deleteVideoFile(paneId, asset.artifactId, label, t)); }}><Trash2 aria-hidden="true" /></button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : <p className="jc-muted jc-empty">{t("No files yet.")}</p>}
      {details ? <FileInfoDialog artifactId={details.artifactId} filename={videoAssetFileName(details)} asset={details} onClose={() => setDetails(null)} /> : null}
    </div>
  );
}
