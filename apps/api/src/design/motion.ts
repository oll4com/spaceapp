import { DESIGN_MOTION_PRESETS, resolveDesignFormat, type DesignRequest } from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";

const script = new URL("../../../../scripts/space-design-motion.mjs", import.meta.url).pathname;

type MotionRequest = Pick<DesignRequest, "engine" | "templateId" | "params" | "formatIds">;
const presetOf = (request: Pick<MotionRequest, "params">) => DESIGN_MOTION_PRESETS.find((entry) => entry.id === request.params?.motionPreset) ?? null;

/** A new request that names a ready motion (params.motionPreset, stage 12) must be one the script can render. */
export function checkMotionPreset(request: MotionRequest): void {
  if (request.params?.motionPreset === undefined) return;
  const preset = presetOf(request);
  if (!preset) throw new SpaceConflictError(`params.motionPreset must be one of ${DESIGN_MOTION_PRESETS.map((entry) => entry.id).join(", ")}.`);
  if (request.engine !== "MOTION" || !request.templateId) throw new SpaceConflictError("A motion preset needs engine MOTION and the templateId of the design it animates.");
  if (preset.templateId && preset.templateId !== request.templateId) throw new SpaceConflictError(`The ${preset.id} preset animates the ${preset.templateId} template only.`);
  if (preset.id === "carousel-reel" && !(Array.isArray(request.params.slides) && request.params.slides.length)) throw new SpaceConflictError("The carousel-reel preset needs params.slides: one entry per page.");
  const still = request.formatIds.find((id) => !resolveDesignFormat(id)?.maxDurationSec);
  if (still) throw new SpaceConflictError(`${still} is an image-only format: a motion preset needs a format with a maxDurationSec (square, story, x, linkedin, ...).`);
}

/** What a request with a ready motion asks of the designer: run the script, never write a composition. Empty without a preset. */
export function motionNote(request: MotionRequest, motion: { defaultDurationSec: number; gif: boolean }): string {
  const preset = request.engine === "MOTION" && request.templateId ? presetOf(request) : null;
  if (!preset) return "";
  return `A ready motion preset (params.motionPreset): write no composition. Save this answer's params and brandKit as JSON files in a scratch directory and, for each format, run `
    + `\`node ${script} --preset ${preset.id} --template ${request.templateId} --format <formatId> --params <params.json> --brand-kit <brandKit.json> --duration ${motion.defaultDurationSec}${motion.gif ? " --gif" : ""} --out <scratch directory>\` `
    + `(add --background <path> or --logo <path> from space_design_asset_file when the still has a picture or the kit's logo is an artifact). Look at its start.png, middle.png and end.png, then space_design_save_asset motion.mp4${motion.gif ? " and motion.gif" : ""} `
    + "with engine MOTION and parentAssetId the still design the brief names, and deliver. ";
}
