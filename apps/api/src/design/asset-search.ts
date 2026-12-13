import type { DesignAsset } from "@space/contracts";
import { rankByWords } from "../nous/retrieval.js";

const textsOf = (value: unknown): string[] => typeof value === "string" ? [value]
  : Array.isArray(value) ? value.flatMap(textsOf) : value && typeof value === "object" ? Object.values(value).flatMap(textsOf) : [];

/** The library's designs whose label, description, prompt or template text share words with `q`, best first (rankByWords, no top-N; ties keep the newest first). */
export const searchDesignAssets = (assets: readonly DesignAsset[], q: string): DesignAsset[] =>
  rankByWords(assets, (asset) => [asset.label, asset.description, asset.prompt, ...textsOf(asset.params)].filter(Boolean).join("\n"), q).map((match) => match.doc);
