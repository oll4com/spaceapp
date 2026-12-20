import { SpaceNotFoundError, type SpaceStore } from "@space/runtime";

/** A task opens only its owner's own clipboard PLAN (operator 20/12). */
export async function assertTaskPlan(store: Pick<SpaceStore, "getClipboardItem">, ownerUserId: string, planId: string | null | undefined): Promise<void> {
  if (!planId) return;
  const plan = await store.getClipboardItem(ownerUserId, planId);
  if (plan?.source !== "PLAN") throw new SpaceNotFoundError("Plan was not found.");
}
