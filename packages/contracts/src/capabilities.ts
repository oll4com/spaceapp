import { z } from "zod";

/**
 * What the Nous phone app can ask its box for (plan clipboard:lIJvTm_bz0ck step Β1): one generic card per kind, so a new SpaceApp tool
 * reaches the phone with a box update and no new APK.
 */
export const nousCardKindSchema = z.enum(["result", "progress", "decision", "live", "form", "list"]);
export type NousCardKind = z.infer<typeof nousCardKindSchema>;

/** none: only reads; act: changes the person's things (each call is still checked by the box); decide: waits for the person's signed decision. */
export const nousCapabilityApprovalSchema = z.enum(["none", "act", "decide"]);
export type NousCapabilityApproval = z.infer<typeof nousCapabilityApprovalSchema>;

export const nousCapabilitySchema = z.object({
  tool: z.string().min(1),
  description: z.string(),
  card: nousCardKindSchema,
  approval: nousCapabilityApprovalSchema
});
export type NousCapability = z.infer<typeof nousCapabilitySchema>;

export const nousCapabilitiesResponseSchema = z.object({ capabilities: z.array(nousCapabilitySchema) });
export type NousCapabilitiesResponse = z.infer<typeof nousCapabilitiesResponseSchema>;

/** One card on a turn's ANSWER (meta.cards, plan clipboard:lIJvTm_bz0ck step Β2): what a tool did, shown with its kind's generic card. */
export const nousCardSchema = z.object({
  kind: nousCardKindSchema, tool: z.string().min(1), title: z.string(),
  /** A live card's pane (space_focus_pane, space_look): the pane whose page the phone opens. */
  paneId: z.string().optional(),
  /** A look at a live browser page (space_look): the phone asks whether to open its live preview (live box 4/12, nous_msg:26ca27e6). */
  preview: z.boolean().optional(),
  /** The preview's browser closed and no live one replaced it in its room (nous_msg:eee1d730): the phone says so, with the pane's last report. */
  closed: z.boolean().optional(), report: z.string().optional(),
  /** space_skill_save's skill name: the phone's "I learned something" card keeps, corrects or deletes it (step Δ6). */
  skill: z.string().optional()
});
export type NousCard = z.infer<typeof nousCardSchema>;
