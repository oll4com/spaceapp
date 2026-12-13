import { randomBytes } from "node:crypto";
import { designCarouselSlidesSchema, orderDesignAssetGroups, type DesignAsset } from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";

/** Compose first/last-page content in one place for renders and the Studio's page previews. */
export function carouselPageParams(base: Record<string, unknown>, slide: Record<string, unknown>, index: number, count: number) {
  return { ...base, ...slide, colors: { ...(base.colors as object ?? {}), ...(slide.colors as object ?? {}) },
    position: `${index + 1} / ${count}`, swipe: index === 0 && count > 1 ? "Swipe to continue" : "",
    cta: index === count - 1 ? slide.cta ?? base.cta ?? "" : "" };
}

/** No page count cap: a long carousel is rendered sequentially through the per-owner renderer queue. */
export async function renderCarousel(input: { templateId: string; params?: Record<string, unknown>; slides?: Record<string, unknown>[] },
  renderPage: (params: Record<string, unknown>, groupId: string, groupIndex: number) => Promise<DesignAsset>): Promise<DesignAsset[]> {
  if (input.templateId !== "carousel-slide") throw new SpaceConflictError("slides are only supported by carousel-slide.");
  const slides = designCarouselSlidesSchema.parse(input.slides);
  const groupId = `dgroup:${randomBytes(9).toString("base64url")}`;
  const assets: DesignAsset[] = [];
  for (const [index, slide] of slides.entries()) assets.push(await renderPage(carouselPageParams(input.params ?? {}, slide, index, slides.length), groupId, index));
  return assets;
}

/** Repository reads are newest-first; a request's ids retain the caller's order between carousel groups. */
export function deliveredAssetOrder(assets: DesignAsset[], ids: string[]) {
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  return orderDesignAssetGroups([...new Set(ids)].flatMap((id) => byId.has(id) ? [byId.get(id)!] : []));
}
