import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ApiProviderAccount } from "@space/contracts";
import { cliAccountAvailability, cliAccountAzurePool, CODEX_AZURE_PROFILE_ID } from "../src/features/cli-accounts/cli-account-availability.js";

const azure = { id: "gateway-azure_openai", providerId: "azure_openai", label: "Azure OpenAI", status: "CONNECTED", balance: "$3,405.19",
  limit: "$5,000.00", remainingPercent: 68.1, detail: "Shared sponsorship credit" } as ApiProviderAccount;
const pick = (data: ApiProviderAccount[] | null) => cliAccountAvailability({ runtimeId: "cli:codex", profileId: CODEX_AZURE_PROFILE_ID, identity: null, clock: 0,
  quota: { codex: null, agy: null, claude: null, fetchedAt: 0, api: data && { data, pagination: { page: 1, pageSize: 100, totalItems: data.length, totalPages: 1 } } } as never });

describe("Codex provider picker: Azure OpenAI", () => {
  it("shows the credit Resources shows", () => {
    expect(pick([azure])).toMatchObject({ tone: "ready", percent: 68.1, label: "$3,405.19 left", detail: "Azure credits · 68% left of $5,000.00" });
  });
  it("stays plain Azure credits until Resources has read it", () => {
    expect(pick(null)).toMatchObject({ tone: "neutral", percent: null, label: "Azure credits" });
    // 12/12: Space Gateway's own Azure stop with $3,405.19 of the credit left read "No balance"; the balance and the stop now show.
    expect(pick([{ ...azure, status: "EXHAUSTED" }])).toMatchObject({ tone: "blocked", percent: 68.1, label: "$3,405.19 left", detail: "Gateway stop reached · 68% left of $5,000.00" });
    expect(pick([{ ...azure, status: "EXHAUSTED", balance: null }])).toMatchObject({ tone: "blocked", label: "No balance" });
  });
});

describe("a new Codex pane's provider", () => {
  it("follows the last chosen Azure even when Add panes gave the pane a model (12/12: such panes opened on Space Gateway)", () => {
    const source = readFileSync(resolve(__dirname, "../src/features/terminal-pane/TerminalPane.tsx"), "utf8");
    expect(source).toMatch(/DEFAULT_CLI_RUNTIME_ID && \(!pane\.modelId \|\| \(\(readLastCliAccountProfileId\("cli:codex"\) === CODEX_AZURE_PROFILE_ID \|\| isCodexPinnedProfileId\(/);
    expect(source, "an optimistic pane's null start must not wipe the Azure choice").toContain('if (!started && azure && !pane.id.startsWith("pane:optimistic-")) {');
  });

  it("lists every pooled Azure resource, with its own billing reading when available", () => {
    const quota = (row: ApiProviderAccount) => ({ codex: null, agy: null, claude: null, fetchedAt: 0, api: { data: [row], pagination: { page: 1, pageSize: 100, totalItems: 1, totalPages: 1 } } }) as never;
    const pooled = { ...azure, pooledAccounts: [{ label: "space-oll4-aoai", status: "CONNECTED", credit: { left: 3100, granted: 5000, currency: "USD", readAt: "2026-12-16T00:00:00Z", source: "Billing", scope: "Subscription", stale: false } }, { label: "space-pir-aoai", status: "EXHAUSTED" }] } as ApiProviderAccount;
    const members = cliAccountAzurePool("cli:codex", quota(pooled))!;
    expect(members.map((member) => [member.name, member.availability.label, member.availability.tone, member.availability.percent])).toEqual([
      ["space-oll4-aoai", "$3,100.00 left", "ready", 62], ["space-pir-aoai", "Quota exhausted", "blocked", null]]);
    expect(members[1]?.availability.detail).toContain("Balance not reported");
    expect(pick([pooled])).toMatchObject({ label: "Account credits", percent: null });
    const second = { ...pooled.pooledAccounts![0]!, label: "other", credit: { ...pooled.pooledAccounts![0]!.credit!, left: 5000, stale: true } };
    expect(cliAccountAzurePool("cli:codex", quota({ ...pooled, pooledAccounts: [second] }))?.[0]?.availability).toMatchObject({ label: "$5,000.00 left", detail: expect.stringContaining("Last known") });
    // A paused account stays on the Resources card but is not one the pool menu picks from, and the active one keeps its credit.
    const paused = { ...azure, pooledAccounts: [{ label: "space-old-aoai", status: "PAUSED" as const }, pooled.pooledAccounts![0]!] } as ApiProviderAccount;
    expect(cliAccountAzurePool("cli:codex", quota(paused))?.map((member) => member.name)).toEqual(["space-oll4-aoai"]);
    expect(pick([paused])).toMatchObject({ label: "$3,100.00 left", percent: 62 });
    expect(cliAccountAzurePool("cli:codex", quota(azure))).toBeNull();
    expect(cliAccountAzurePool("cli:claude", quota(pooled))).toBeNull();
  });
});
