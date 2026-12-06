import { existsSync, readFileSync } from "node:fs";
import { SPACE_INSTALL_ROOT } from "@space/contracts";

/** The daily picker's choice of free OpenCode Zen model (scripts/space-opencode-free-model-picker.mjs). */
export const OPENCODE_FREE_MODEL_STATE_FILE = `${SPACE_INSTALL_ROOT}/var/space-opencode-free-model.json`;

export function readActiveFreeOpenCodeModel(stateFile = OPENCODE_FREE_MODEL_STATE_FILE): string {
  try {
    if (existsSync(stateFile)) {
      const data = JSON.parse(readFileSync(stateFile, "utf8"));
      if (typeof data?.modelId === "string" && data.modelId.length > 0) {
        return data.modelId;
      }
    }
  } catch {
    // A missing, half-written or malformed state file falls back to the default model below.
  }
  return "opencode/big-pickle";
}

/** A free OpenCode Zen model ("big-pickle", "opencode/big-pickle", "opencode/<id>-free"); Space never hands pane work to one (operator 3/12, nous_msg:711db3e3). */
export function isFreeZenModel(modelId: string | null | undefined): boolean {
  const match = /^(?:opencode\/)?([^/]+)$/i.exec(modelId?.trim() ?? "");
  return Boolean(match && (match[1]!.toLowerCase() === "big-pickle" || /-free$/i.test(match[1]!)));
}
