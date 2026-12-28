import { claudePaneModelFamily } from "../cli-adapters/model-picker.js";
export { engineerPinnedPane } from "../cli-adapters/model-picker.js";
import { TASK_MODELS } from "../nous/model-routing.js";

/** Operator 5/12 (nous_msg:8d9515827e4b4fe4b6fcbd66): the Engineer Copilot always works on Opus or higher; Astra is the code rule's only other model. */
export const ENGINEER_MODELS = TASK_MODELS["code change"];
export const ENGINEER_MODEL_RULE = "The Engineer Copilot runs only on Claude Opus, or GPT-6 Astra while Claude has no room (operator 5/12); never Sonnet, Haiku, Sol, Flash or Neon.";

/** Opus (a Claude pick or a full Claude id) always; Astra only while Claude has no room (`claudeShut`); anything else never. */
export function engineerModelAllowed(model: string | null | undefined, claudeShut: boolean): boolean {
  // format: id-prefix
  if (claudePaneModelFamily(model ?? null) === "opus" || /^opus(?:$|[-[])/i.test(model ?? "")) return true;
  return claudeShut && /^gpt-6-astra(?:$|[-:])/.test(model ?? "");
}
