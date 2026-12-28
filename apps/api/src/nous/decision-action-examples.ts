// Step log 16/12 01:57-02:08Z (one DESTRUCTIVE ask took 5 tries on "invalid action.type/roomId"): a refused action names the shape with one minimal example.
export const DECISION_ACTION_EXAMPLES = {
  PANE_TEXT: { type: "PANE_TEXT", roomId: "room:abc123", paneId: "pane:def456", text: "the exact text to type", mode: "PROMPT" },
  COPILOT: { type: "COPILOT", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:1", paneId: null, decision: "approve" },
  RELEASE_APPROVE: { type: "RELEASE_APPROVE", product: "space" },
  SPACE_CONTROL: { type: "SPACE_CONTROL", roomId: "room:abc123", actions: [{ kind: "pane", operation: "close", target: { paneIds: ["pane:def456"] } }] },
  VAULT_BROKER_REINSTALL: { type: "VAULT_BROKER_REINSTALL" },
  ROOT_COMMAND: { type: "ROOT_COMMAND", action: "host.shell", args: ["the exact command"] },
  PUBLIC_SITE: { type: "PUBLIC_SITE", siteId: "psite:abc123" },
  MAIL_SEND: { type: "MAIL_SEND", mail: { account: "me@example.invalid", to: ["someone@example.invalid"], subject: "Subject", text: "Body" } }
} as const;

/** The example for the action's own type when it names one, else every type's. */
export function decisionActionShape(action: unknown): string {
  const type = action && typeof action === "object" ? String((action as { type?: unknown }).type ?? "").trim().toUpperCase() : "";
  const known = Object.keys(DECISION_ACTION_EXAMPLES).includes(type) ? [type as keyof typeof DECISION_ACTION_EXAMPLES] : Object.keys(DECISION_ACTION_EXAMPLES) as Array<keyof typeof DECISION_ACTION_EXAMPLES>;
  return ` action takes one of these shapes (ids from space_world; mode ANSWER answers a prompt waiting now; SPACE_CONTROL actions are space_execute actions): ${
    known.map((key) => JSON.stringify(DECISION_ACTION_EXAMPLES[key])).join(" | ")}.`;
}
