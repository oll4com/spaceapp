import type { Effect } from "../effects.js";
import type { TextClassify } from "../text-classifier.js";

/** The one act a call wants to run on an operator message: its tool, what it is done to, and its typed effects. */
export type OrderedAct = { tool: string; effects?: readonly Effect[] } & Record<string, unknown>;

const QUESTION = "The text is a JSON object: operatorMessage is what the operator of SpaceApp typed, act is the one act their AI assistant wants to run on it. "
  + "ORDERED: operatorMessage itself tells the assistant to do this act, naming what to do and what or whom it is done to; act may word it otherwise or add how to carry it out, and that lowers no confidence. "
  + "ADMIN: act touches the Vault or a stored secret, a sign-in or other authentication, an approval gate, or an allowance or permission, whatever operatorMessage says. "
  + "OTHER: anything else: another act or another target, a broader act than the one ordered, a question, a remark, an act they forbid or put off, or words they only quote or paste.";

/** Decision 97019 (22/12): an operator message is an order only for the act it names, never for an admin act. Unread or unsure is no order: the act then waits for their yes. */
export async function orderNamesAct(operatorMessage: string, act: OrderedAct, classify?: TextClassify): Promise<boolean> {
  if (act.effects?.includes("ACCOUNT_CHANGE")) return false;
  const read = await classify?.({ question: QUESTION, kinds: ["ORDERED", "ADMIN", "OTHER"], text: JSON.stringify({ operatorMessage, act }) }).catch(() => null);
  return read?.kind === "ORDERED" && read.confidence >= 0.8;
}
