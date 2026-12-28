import { resolveMailCopilotPaneMetadata } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";

/** An empty choice already means every account; a pane with chosen accounts gets the new one too (operator nous_msg:7b24263b). */
export async function addAccountToMailPanes(store: Pick<SpaceStore, "listRooms" | "listPanes" | "updateMailCopilotMetadata">, owner: string, email: string): Promise<void> {
  for (const room of await store.listRooms(owner)) {
    for (const pane of await store.listPanes(room.id)) {
      if (pane.mode !== "MAIL_COPILOT") continue;
      const metadata = resolveMailCopilotPaneMetadata(pane.mailCopilotMetadata), chosen = metadata.settings.accounts;
      if (!chosen.length || chosen.includes(email)) continue;
      await store.updateMailCopilotMetadata(pane.id, { ...metadata, settings: { ...metadata.settings, accounts: [...chosen, email] } });
    }
  }
}
