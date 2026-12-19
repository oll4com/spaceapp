import { useEffect, useMemo, useState } from "react";
import { orderDesignAssetGroups, DESIGN_FORMATS, DESIGN_NETWORK_LABELS, DESIGN_NETWORKS, resolveDesignFormat, type DesignAsset, type DesignBrandKit, type DesignNetwork } from "@space/contracts";
import { api } from "../../api.js";
import { FileInfoDialog } from "../file-info/FileInfoDialog.js";
import { Download, Info, Paperclip, Star, Trash2 } from "../ui-theme/app-icons.js";
import { designAssetFileName, designFormatLabel } from "./StudioView.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

/** The library: the assets (pinned Media artifacts) a page at a time with their versions, filtered by network, format or brand kit, searched by its words, starred as a favourite. */
export function LibraryTab({ paneId, assets, brandKits, more, onOpen, onChanged, onUploadFiles, onMore }: { paneId: string; assets: DesignAsset[]; brandKits: DesignBrandKit[]; more?: boolean; onOpen(asset: DesignAsset): void; onChanged(): void; onUploadFiles(): void; onMore(): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [network, setNetwork] = useState<DesignNetwork | "">("");
  const [formatId, setFormatId] = useState("");
  const [brandKitId, setBrandKitId] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [details, setDetails] = useState<DesignAsset | null>(null);
  const [query, setQuery] = useState("");
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  // The server's ranked matches (rankByWords over every asset, not only the loaded ones); null shows the loaded library.
  const [found, setFound] = useState<DesignAsset[] | null>(null);
  useEffect(() => {
    const q = query.trim();
    if (!q && !favouritesOnly) { setFound(null); return; }
    let current = true;
    const timer = setTimeout(() => {
      api.designAssets(paneId, { ...(q ? { q } : {}), ...(favouritesOnly ? { favorite: true } : {}) })
        .then((response) => { if (current) setFound(response.assets); })
        .catch((error: unknown) => { if (current) setMessage(error instanceof Error ? error.message : uiText(language, "The search failed.")); });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
    // `assets` changes only when a library refresh brings something new, so a star or a removal shows in the results too.
  }, [assets, favouritesOnly, language, paneId, query]);
  const shown = useMemo(() => orderDesignAssetGroups(found ?? assets).filter((asset) => (!formatId || asset.formatId === formatId)
    && (!network || resolveDesignFormat(asset.formatId)?.network === network) && (!brandKitId || asset.brandKitId === brandKitId)), [assets, brandKitId, formatId, found, network]);
  // Versions of every design in one pass (a filter per tile was quadratic).
  const versions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const asset of assets) if (asset.parentAssetId) counts.set(asset.parentAssetId, (counts.get(asset.parentAssetId) ?? 0) + 1);
    return counts;
  }, [assets]);
  async function remove(asset: DesignAsset) {
    setMessage(null);
    try { await api.deleteDesignAsset(paneId, asset.id); setMessage(t("Removed from the library; its Media file expires in 7 days.")); onChanged(); }
    catch (error) { setMessage(error instanceof Error ? error.message : t("The design could not be removed.")); }
  }
  async function toggleFavourite(asset: DesignAsset) {
    setMessage(null);
    try { await api.setDesignAssetFavorite(paneId, asset.id, !asset.favorite); onChanged(); }
    catch (error) { setMessage(error instanceof Error ? error.message : t("The favourite could not be saved.")); }
  }
  return (
    <div className="dz-library" role="tabpanel" id="jc-panel-library" aria-labelledby="jc-tab-library">
      <div className="dz-row dz-filters">
        <label className="jc-field"><span>{t("Search")}</span>
          <input type="search" value={query} aria-label={t("Search designs")} placeholder={t("Words in the text or description…")} onChange={(event) => setQuery(event.target.value)} /></label>
        <button type="button" className="jc-button ghost" aria-pressed={favouritesOnly} onClick={() => setFavouritesOnly((on) => !on)}><Star aria-hidden="true" /> {t("Favourites")}</button>
        <label className="jc-field"><span>{t("Network")}</span>
          <select value={network} aria-label={t("Filter by network")} onChange={(event) => { setNetwork(event.target.value as DesignNetwork | ""); setFormatId(""); }}>
            <option value="">{t("All")}</option>
            {DESIGN_NETWORKS.map((id) => <option key={id} value={id}>{t(DESIGN_NETWORK_LABELS[id])}</option>)}
          </select></label>
        <label className="jc-field"><span>{t("Format")}</span>
          <select value={formatId} aria-label={t("Filter by format")} onChange={(event) => setFormatId(event.target.value)}>
            <option value="">{t("All")}</option>
            {DESIGN_FORMATS.filter((entry) => !network || entry.network === network).map((entry) => <option key={entry.id} value={entry.id}>{t(entry.label)}</option>)}
          </select></label>
        <label className="jc-field"><span>{t("Brand kit")}</span>
          <select value={brandKitId} aria-label={t("Filter by brand kit")} onChange={(event) => setBrandKitId(event.target.value)}>
            <option value="">{t("All")}</option>
            {brandKits.map((kit) => <option key={kit.id} value={kit.id}>{kit.name}</option>)}
          </select></label>
        <button type="button" className="jc-button ghost" onClick={onUploadFiles} title={t("Upload files to the designer's CLI")}><Paperclip aria-hidden="true" /> {t("Upload files")}</button>
      </div>
      {shown.length ? (
        <ul className="dz-library-grid" aria-label={t("Designs")}>
          {shown.map((asset) => (
            <li key={asset.id} className="dz-library-item">
              <button type="button" className="dz-thumb" onClick={() => onOpen(asset)} title={t("Open in the Studio")}>
                {asset.mimeType === "video/mp4" ? <span className="dz-thumb-video">MP4</span> : <img src={api.artifactFileUrl(asset.artifactId)} alt={asset.label ?? ""} loading="lazy" />}
              </button>
              <span className="jc-row-meta">{asset.groupId ? <>{t("Carousel page {number}", { number: (asset.groupIndex ?? 0) + 1 })} · </> : null}{designFormatLabel(t, asset.formatId)} · {asset.width}×{asset.height}{versions.get(asset.id) ? ` · ${t(versions.get(asset.id) === 1 ? "{count} version" : "{count} versions", { count: versions.get(asset.id)! })}` : ""}</span>
              <span className="dz-library-actions">
                <button type="button" className="jc-icon-button dz-favourite" aria-pressed={Boolean(asset.favorite)} aria-label={t("Favourite")}
                  title={t(asset.favorite ? "Remove from favourites" : "Add to favourites")} onClick={() => void toggleFavourite(asset)}><Star aria-hidden="true" /></button>
                <button type="button" className="jc-icon-button" aria-label={t("Details")} title={t("Details: what it shows, who made it, its metadata")} onClick={() => setDetails(asset)}><Info aria-hidden="true" /></button>
                <a className="jc-icon-button" href={api.artifactFileUrl(asset.artifactId)} download={designAssetFileName(asset)} aria-label={t("Download")} title={t("Download")}><Download aria-hidden="true" /></a>
                <button type="button" className="jc-icon-button" aria-label={t("Remove from the library")} title={t("Remove from the library")} onClick={() => void remove(asset)}><Trash2 aria-hidden="true" /></button>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="jc-muted jc-empty">{t("No designs match.")}</p>}
      {more && !found ? <button type="button" className="jc-button ghost" onClick={onMore}>{t("Load earlier")}</button> : null}
      {message ? <p className="jc-message" role="status">{message}</p> : null}
      {details ? <FileInfoDialog artifactId={details.artifactId} filename={designAssetFileName(details)} asset={details} onClose={() => setDetails(null)} /> : null}
    </div>
  );
}
