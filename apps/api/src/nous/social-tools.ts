import type { z } from "zod";
import { ConnectorError } from "../dot-connectors.js";
import type { schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";

// space_social_read (plan clipboard:pYBMqb_11b-v step 4): Nous reads the accounts connected in Nous Cloud › Connections. Read only.
export function socialToolHandlers(deps: Pick<NousToolDeps, "social">) {
  return {
    async space_social_read(args: z.infer<(typeof schemas)["space_social_read"]>, ctx: NousToolContext): Promise<NousToolOutcome> {
      if (!deps.social) return { ok: false, display: "Connections are unavailable on this SpaceApp", result: "Connections are unavailable on this SpaceApp." };
      try {
        const read = await deps.social.read(ctx.owner, { network: args.network, what: args.what, ...(args.account ? { account: args.account } : {}), ...(args.cursor ? { cursor: args.cursor } : {}) });
        const items = Array.isArray(read.items) ? (read.items as unknown[]).length : null;
        return { ok: true, display: items === null ? `Read ${read.account}'s profile` : `Read ${items} posts of ${read.account}`, result: JSON.stringify(read) };
      } catch (error) {
        // Not connected is the operator's state, not a broken tool: answer it as a normal result.
        if (error instanceof ConnectorError && (error.code === "SOCIAL_NEEDS_CONNECTION" || error.code === "SOCIAL_RECONNECT"))
          return { ok: true, display: error.message, result: JSON.stringify({ connected: false, network: args.network, hint: error.message }) };
        if (error instanceof ConnectorError) return { ok: false, display: error.message, result: error.message };
        throw error;
      }
    }
  };
}
