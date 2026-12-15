// Why a CLI is missing from the public SpaceApp image, in plain words. The registry shows these as "Not installed", not ERROR.
const reasons: Record<string, string> = {
  hermes: "Hermes Agent is a Python application with its own installer; this SpaceApp image has no pinned install for it yet.",
  omp: "Oh My Pi needs the Bun runtime, which this SpaceApp image does not include.",
  muse: "Muse Code has no public package, only its own installer, which this SpaceApp image does not bundle."
};

export function publicImageMissingReason(key: string, displayName: string): string {
  return `Not installed. ${reasons[key] ?? `${displayName} is not part of this SpaceApp image; update SpaceApp to get it.`}`;
}
