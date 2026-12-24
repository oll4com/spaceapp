import type { FastifyRequest } from "fastify";
import { NOUS_ROOT_ACCEPTED, type NousDecision, type NousDecisionAnswerInput } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import { createPinCheck, requestGrant, type PinVault } from "../protected-actions.js";
import { rootGuardHost } from "../root-guard.js";
import { GitControlError } from "../source-control/errors.js";

/** What the operator's press brings to the action: a ROOT_COMMAND's grant, which space-guard checks and spends itself. */
export type OperatorPress = { grant?: unknown };
type Answer = (owner: string, id: string, input: NousDecisionAnswerInput, options: { pin(decision: NousDecision): Promise<OperatorPress> }) => Promise<NousDecision>;

/** A signed-in person's answer to a Nous decision: the only one that can say yes to what nothing brings back, with the protection PIN when it is on. */
export function pinnedAnswer(store: SpaceStore, vault: ReturnType<PinVault> | undefined, answer: Answer) {
  const requirePin = createPinCheck(store, () => vault ?? { repository: null, broker: {} } as never);
  return (request: FastifyRequest, owner: string, id: string, input: NousDecisionAnswerInput) =>
    answer(owner, id, input, { pin: async ({ action, title }) => {
      if (action?.type !== "ROOT_COMMAND") { await requirePin(request, "nous.irreversible-yes", title); return {}; }
      if (request.user?.role !== "ADMIN") throw new GitControlError("FORBIDDEN", "Root commands need the ADMIN role.", 403);
      if (!action.host && NOUS_ROOT_ACCEPTED.includes(action.action)) return {};
      return { grant: requestGrant(request, { action: action.action, targets: [await rootGuardHost(action.host), ...action.args] }) };
    } });
}
