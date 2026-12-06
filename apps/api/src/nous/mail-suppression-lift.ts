import type { z } from "zod";
import { normalizeSuppressionPattern } from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";
import type { schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";

const operatorLifts = (result: string): NousToolOutcome => ({ ok: false, refused: true, display: "The operator lifts this suppression", result });

/** Operator 29/11: under "May send to third parties" Nous lifts a HARD_BOUNCE our own setup caused; any other reason stays the operator's. */
export function mailSuppressionLiftHandler(deps: Pick<NousToolDeps, "mailCampaigns" | "coversApproval">) {
  return {
    async space_mail_suppression_lift(args: z.infer<(typeof schemas)["space_mail_suppression_lift"]>, ctx: NousToolContext): Promise<NousToolOutcome> {
      if (!deps.mailCampaigns) return { ok: false, display: "Mail Campaigns are unavailable", result: "Mail Campaigns are unavailable" };
      if (!await deps.coversApproval?.(ctx.owner).catch(() => false)) return operatorLifts("\"May send to third parties\" is off (or Nous is off): the operator lifts it in Mail Copilot → Campaigns. Nothing lifted.");
      const pattern = normalizeSuppressionPattern(args.pattern);
      if (!pattern) return { ok: false, display: "Not an address or @domain", result: args.pattern };
      try {
        const { removed } = await deps.mailCampaigns.removeSuppression(ctx.owner, pattern, `Nous (${args.why})`, "HARD_BOUNCE");
        return { ok: removed, display: removed ? `Lifted the bounce suppression of ${pattern}` : "Nothing to lift", result: removed ? `${pattern} can be mailed again.` : `${pattern} is not suppressed.` };
      } catch (error) {
        if (error instanceof SpaceConflictError) return operatorLifts(error.message);
        throw error;
      }
    }
  };
}
