import { describe, expect, it, vi } from "vitest";
import { generateVaultTransportKey, sealVaultEnvelope, vaultAgentResultSchema, vaultRandomBytes, type Pane, type VaultItemRecord } from "@space/contracts";
import { createVaultAgent } from "../src/vault/agent.js";
import { readBackMissing, vaultSigninHold } from "../src/signin-readback.js";
import { fakeRepository, enrollment, itemRecord } from "./support/vault-fakes.js";

// Chrome imports (plan clipboard:SMcT__jALB6R): logins carry the Google account they came from. Agents and Nous see the account
// per handle, and a fill into a pane browser on account X prefers X's login of the same site and username. Synthetic values only.
const LOGIN = "https://login.example";
const WORK = "google_account:work-1";
const HOME = "google_account:home-1";
const KEY = "A".repeat(22);
const BROWSER = { id: "pane:browser0001", roomId: "room:vaultroom1", mode: "BROWSER", isClosed: false } as Pane;

async function harness(paneAccount: string | null, undelegated: Array<"home" | "work" | "plain"> = [], site: { stored: string; target: string; delegated: string[]; label?: string } = { stored: LOGIN, target: LOGIN, delegated: [LOGIN] }, browserExtra: Record<string, unknown> = {}, pane: Pane = BROWSER) {
  const repository = fakeRepository();
  const { body } = await enrollment((await generateVaultTransportKey()).publicKey, "user:alice");
  const { sealedServerShare: _sealed, ...rest } = body;
  await repository.enroll("user:alice", { ...rest, serverShareEnvelope: await sealVaultEnvelope(vaultRandomBytes(32), vaultRandomBytes(32), { ownerUserId: "user:alice", vaultId: body.vaultId, keyVersion: 1, purpose: "SERVER_SHARE" }) });
  await repository.enableAgentAccess("user:alice");
  const add = async (googleAccountId: string | null, loginKey: string | null) => {
    const record = await itemRecord("user:alice", body.vaultId);
    const item: VaultItemRecord = { ...record, metadata: { ...record.metadata, ...(site.label ? { label: site.label } : {}), origins: [site.stored], googleAccountId, loginKey } };
    await repository.saveItem("user:alice", item);
    return item.metadata.id;
  };
  const items = { home: await add(HOME, KEY), work: await add(WORK, KEY), plain: await add(null, null) };
  await repository.createDelegation("user:alice", { keyEnvelope: { sealed: "key" }, fillEnvelopes: {}, certificate: { claims: { generation: 1, vaultId: body.vaultId,
    items: Object.entries(items).filter(([name]) => !undelegated.includes(name as never)).map(([, handle]) => ({ handle, origins: site.delegated, fields: ["USERNAME", "PASSWORD", "OTP"], approvalMode: "FULL", submit: true })) } } } as never);
  const issueUse = vi.fn<(input: { handle: string }) => Promise<{ capability: { claims: string } }>>(async () => ({ capability: { claims: "signed by the broker" } }));
  const vaultFill = vi.fn(async () => ({ status: "FILLED" as const, reason: null, sealedGenerated: null }));
  const protection = { ownerOf: async () => null, protect: async () => true, unprotect: async () => true, flowHold: () => null, holdFlow: () => undefined, endFlow: () => undefined };
  const agent = createVaultAgent({ repository, broker: { issueUse } as never, protection: protection as never, listPanes: async () => [pane], paneOwner: async () => "user:alice",
    browser: { vaultTarget: async () => ({ eligible: true, reason: null, targetId: "t", frameId: "f", origin: site.target, document: "d" }), vaultFill, ...browserExtra },
    googleAccounts: async () => [{ id: WORK, email: "work@example.com" }, { id: HOME, email: "home@example.com" }], paneAccount: async () => paneAccount });
  const call = (path: "list" | "fill" | "totp-fill" | "card-fill", body: Record<string, unknown>) =>
    agent.call({ owner: "user:alice", paneId: "pane:cliterminal1", roomId: BROWSER.roomId, path, body, traceId: "trace" });
  const audits = async () => (await repository.listAudit("user:alice", { limit: 1 })).map((entry) => entry.event);
  return { items, call, issueUse, audits, vaultFill };
}

describe("Vault fills in a subagent's own tab (operator 14/12)", () => {
  it("activates the tab the fill names first, so it never lands in another agent's active tab; an unknown tab fills nothing", async () => {
    let active = "tab-a";
    const activated: string[] = [];
    const h = await harness(null, [], undefined, {
      listPages: async () => ({ activePageId: active, pages: [{ pageId: "tab-a" }, { pageId: "tab-b" }] }),
      activatePage: async (_pane: Pane, pageId: string) => { activated.push(pageId); active = pageId; return {}; },
      vaultTarget: async () => ({ eligible: true, reason: null, targetId: active, frameId: "f", origin: LOGIN, document: "d" })
    });
    expect(await h.call("fill", { handle: h.items.plain, fields: ["PASSWORD"], pageId: "tab-b" })).toMatchObject({ status: "FILLED" });
    expect(activated).toEqual(["tab-b"]);
    expect(h.issueUse).toHaveBeenLastCalledWith(expect.objectContaining({ targetId: "tab-b", pageId: "tab-b" }));
    h.vaultFill.mockClear();
    expect(await h.call("fill", { handle: h.items.plain, fields: ["PASSWORD"], pageId: "tab-gone" })).toMatchObject({ reason: "FLOW_TAB_UNAVAILABLE" });
    expect(h.vaultFill).not.toHaveBeenCalled();
  });

  it("refuses a fill naming no tab on a Subagent Browser with a reason code the agent answer schema carries (live test 14/12: VALIDATION_ERROR)", async () => {
    const h = await harness(null, [], undefined, {}, { ...BROWSER, title: "Subagent Browser" } as Pane);
    const answer = await h.call("fill", { handle: h.items.plain, fields: ["USERNAME", "PASSWORD"], submit: true, targetPaneId: BROWSER.id });
    expect(vaultAgentResultSchema.parse(answer)).toMatchObject({ status: "BLOCKED", reason: "SLOT_TAB_REQUIRED" });
    expect(h.vaultFill).not.toHaveBeenCalled();
  });
});

describe("Vault logins mapped to a Google account", () => {
  it("fills GSIS on any https origin of gsis.gr, never across domains, http or a port (operator 2026-10-30)", async () => {
    const stored = "https://login.gsis.gr";
    for (const target of ["https://oauth2.gsis.gr", "https://www.gsis.gr", stored]) {
      const allowed = await harness(null, [], { stored, target, delegated: [stored] });
      expect(await allowed.call("fill", { handle: allowed.items.plain, fields: ["PASSWORD"] })).toMatchObject({ status: "FILLED" });
      expect(allowed.issueUse).toHaveBeenCalledWith(expect.objectContaining({ origin: target, handle: allowed.items.plain }));
    }
    for (const target of ["https://www.aade.gr", "http://oauth2.gsis.gr", "https://oauth2.gsis.gr:444", "https://login.gsis.gr.evil.test"]) {
      const denied = await harness(null, [], { stored, target, delegated: [stored] });
      expect(await denied.call("fill", { handle: denied.items.plain, fields: ["PASSWORD"] })).toMatchObject({ status: "ORIGIN_MISMATCH", reason: "ORIGIN_NOT_DELEGATED" });
      expect(denied.issueUse).not.toHaveBeenCalled();
    }
  });

  it("counts a fill refused for its origin as tried, and names our own mailbox for a mailbox reset (8/12 Iris)", async () => {
    const stored = "https://www.origin-refused.example";
    const target = "https://origin-refused-auth.example";
    const theirs = await harness(null, [], { stored, target, delegated: [stored], label: "Origin Refused (someone@else.example)" });
    expect(await vaultSigninHold("user:alice", "origin-refused-auth.example", null, async () => 1)).toContain("space_vault_request_fill");
    expect(await theirs.call("fill", { handle: theirs.items.plain, fields: ["PASSWORD"] })).toMatchObject({ status: "ORIGIN_MISMATCH", reason: "ORIGIN_NOT_DELEGATED" });
    expect(readBackMissing("user:alice", target, null)).toBeNull();
    // Not our mailbox: the card reaches the operator.
    expect(await vaultSigninHold("user:alice", "origin-refused-auth.example", null, async () => 1)).toBeNull();
    const ours = await harness(null, [], { stored, target, delegated: [stored], label: "Origin Refused (Work@Example.com)" });
    await ours.call("fill", { handle: ours.items.plain, fields: ["PASSWORD"] });
    const step = await vaultSigninHold("user:alice", "origin-refused-auth.example", null, async () => 1);
    expect(step).toContain("ORIGIN_NOT_DELEGATED");
    expect(step).toContain("work@example.com");
    expect(step).toContain("space_vault_save");
  });

  it("lists the account's address per handle, and none for a login without one", async () => {
    const { items, call } = await harness(null);
    const listed = (await call("list", {})) as { items: Array<{ handle: string; account?: string }> };
    expect(Object.fromEntries(listed.items.map((item) => [item.handle, item.account ?? null]))).toEqual({ [items.home]: "home@example.com", [items.work]: "work@example.com", [items.plain]: null });
  });

  it("filters the list by site (its subdomains too) and by account, so a large Vault answers short", async () => {
    const { items, call } = await harness(null);
    const handles = async (body: Record<string, unknown>) => ((await call("list", body)) as { items: Array<{ handle: string }> }).items.map((item) => item.handle).sort();
    // A page on another origin of the same registrable domain is where these logins fill, so they are listed for it (2026-10-30).
    expect(await handles({ site: "sub.login.example" })).toEqual(Object.values(items).sort());
    expect(await handles({ site: "login.example" })).toEqual(Object.values(items).sort());
    expect(await handles({ site: "https://login.example/signin?x=1" })).toEqual(Object.values(items).sort());
    expect(await handles({ site: "other.example" })).toEqual([]);
    expect(await handles({ account: "WORK@example.com" })).toEqual([items.work]);
    expect(await handles({ site: "login.example", account: "home@example.com" })).toEqual([items.home]);
  });

  it("fills the pane account's login of the same site and username, and audits that login", async () => {
    const { items, call, issueUse, audits } = await harness(WORK);
    expect(await call("fill", { handle: items.home, fields: ["PASSWORD"] })).toMatchObject({ status: "FILLED" });
    expect(issueUse).toHaveBeenLastCalledWith(expect.objectContaining({ handle: items.work }));
    expect((await audits())[0]).toMatchObject({ action: "FILL", result: "FILLED", itemId: items.work });
    await call("totp-fill", { handle: items.home });
    expect(issueUse).toHaveBeenLastCalledWith(expect.objectContaining({ handle: items.work }));
  });

  it("keeps the asked login when the twin is not handed to agents", async () => {
    const { items, call, issueUse } = await harness(WORK, ["work"]);
    expect(await call("fill", { handle: items.home, fields: ["PASSWORD"] })).toMatchObject({ status: "FILLED" });
    expect(issueUse).toHaveBeenLastCalledWith(expect.objectContaining({ handle: items.home }));
  });

  it("keeps the asked login when the pane has no account, the same account, or no twin", async () => {
    for (const [paneAccount, handle] of [[null, "home"], [HOME, "home"], [WORK, "plain"]] as const) {
      const { items, call, issueUse } = await harness(paneAccount);
      await call("fill", { handle: items[handle], fields: ["PASSWORD"] });
      expect(issueUse).toHaveBeenLastCalledWith(expect.objectContaining({ handle: items[handle] }));
    }
  });
});
