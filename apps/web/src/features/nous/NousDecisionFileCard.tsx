import { useContext } from "react";
import { AgentFileMentionContext } from "../terminal-pane/AgentFileLinks.js";
import { Eye, File, FileText, FileVideo, Images, Music2 } from "../ui-theme/app-icons.js";
import { DockButton } from "../dock-kit/DockKit.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import type { DecisionBinaryFile } from "../../live-api.js";


export const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(2)} MB`;

const ICONS = { IMAGE: Images, VIDEO: FileVideo, AUDIO: Music2, PDF: FileText, DOCX: FileText, TEXT: FileText, NONE: File } as const;

/** Operator 18/12: a file a decision sends (a PDF, an image, a video) shows itself, its type and its size in MB, not a line of text. */
export function NousDecisionFileCard({ fileRef, file }: { fileRef: string; file: DecisionBinaryFile }) {
  const links = useContext(AgentFileMentionContext);
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string>) => uiText(language, text, vars);
  const id = encodeURIComponent(fileRef);
  const preview = `/api/artifacts/${id}/preview`;
  const label = t("Preview of {name}", { name: file.name });
  const Icon = ICONS[file.preview];
  const type = file.name.includes(".") ? file.name.split(".").at(-1)!.toUpperCase() : file.mimeType;
  return (
    <div className="nous-file-card">
      <div className="nous-file-card-head">
        <span className="nous-file-card-icon" aria-hidden="true"><Icon /></span>
        <div className="nous-file-card-name"><strong title={file.name}>{file.name}</strong><small>{type} · {megabytes(file.size)}</small></div>
        <DockButton icon={Eye} onClick={() => links?.openHref(`/api/artifacts/${id}/download`)}>{t("Open preview")}</DockButton>
      </div>
      {file.preview === "PDF" ? <iframe className="nous-file-card-view is-page" src={preview} title={label} />
        : file.preview === "IMAGE" ? <img className="nous-file-card-view" src={preview} alt={label} />
        : file.preview === "VIDEO" ? <video className="nous-file-card-view" src={preview} controls playsInline preload="metadata" aria-label={label} />
        : file.preview === "AUDIO" ? <audio src={preview} controls preload="metadata" aria-label={label} /> : null}
    </div>
  );
}
