import { describe, expect, it, vi } from "vitest";
import { failedSigninResetAskHold } from "../src/nous/failed-signin-reset-ask.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

// 1/12 nous_decision:a956d38b: Nous asked leave to reset the eBay password although the stored sign-in failed, which the Vault allows with no order.
const owner = "user:operator";
const ebay = (record: Record<string, unknown>) => ({ list: async () => [{ site: "ebay.com", accountLabel: "main", method: "VAULT_LOGIN", vaultHandle: "vault_item:LTAVx33hW71EutGWEdcS8A", ...record }] }) as never;
const failed = { lastSuccessAt: new Date(Date.now() - 13 * 86_400_000).toISOString(), lastFailureAt: new Date(Date.now() - 3_600_000).toISOString() };
const ask = { title: "Να ζητήσουμε νέο κωδικό eBay (EPN) μέσω Vault με mail επαναφοράς;", text: "LTAVx3 και mVgnh9 δίνουν «password incorrect» στο signin.ebay.com." };

describe("failedSigninResetAskHold", () => {
  it("refuses the 1/12 eBay reset ask: the stored sign-in failed after its last SUCCESS", async () => {
    expect(await failedSigninResetAskHold(ebay(failed), owner, ask)).toMatch(/^ebay\.com: the stored sign-in \(vault_item:LTAVx33hW71EutGWEdcS8A\) failed at .* Nothing asked\.$/);
    expect(await failedSigninResetAskHold(ebay({ ...failed, lastSuccessAt: null }), owner, ask)).toMatch(/^ebay\.com:/);
  });

  it("asks while the sign-in works or nothing shows it failed, for a step only the operator's hands do, and off the reset subject", async () => {
    // Working: workingSigninHold's refusal is the one that applies.
    expect(await failedSigninResetAskHold(ebay({ lastSuccessAt: new Date().toISOString(), lastFailureAt: failed.lastFailureAt }), owner, ask)).toBeNull();
    expect(await failedSigninResetAskHold(ebay({ lastSuccessAt: null, lastFailureAt: null }), owner, ask)).toBeNull();
    expect(await failedSigninResetAskHold(ebay({ ...failed, vaultHandle: null }), owner, ask)).toBeNull();
    expect(await failedSigninResetAskHold(ebay(failed), owner, { ...ask, title: "eBay reset: type the SMS code sent to your phone" })).toBeNull();
    expect(await failedSigninResetAskHold(ebay(failed), owner, { ...ask, title: "Publish the eBay campaign links now?" })).toBeNull();
    expect(await failedSigninResetAskHold({ list: async () => [] }, owner, ask)).toBeNull();
  });

  it("space_ask_operator holds the 1/12 eBay reset decision: nothing asked", async () => {
    const asked = vi.fn(async (input: { title: string }) => ({ id: "nous_decision:r", status: "OPEN", title: input.title }));
    const tools = createNousTools({ ask: asked, siteSignins: ebay(failed), rooms: async () => [], listPanes: async () => [] } as unknown as NousToolDeps);
    expect(await tools.execute("space_ask_operator", { category: "DIRECTION", title: ask.title, body: ask.text, recommendation: "Ναι. Πρόβλεψη: ναι (80%)",
      checked: ["Vault: LTAVx3 and mVgnh9 failed on signin.ebay.com"] }, { owner, turnId: "nous_turn:r", callId: "toolu_r", traceId: "trace:r" }))
      .toMatchObject({ ok: false, refused: true, display: "The Vault may reset this already" });
    expect(asked).not.toHaveBeenCalled();
  });
});
