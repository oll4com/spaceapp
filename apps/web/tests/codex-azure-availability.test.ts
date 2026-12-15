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
    expect(source).toMatch(/DEFAULT_CLI_RUNTIME_ID && \(!pane\.modelId \|\| \(readLastCliAccountProfileId\("cli:codex"\) === CODEX_AZURE_PROFILE_ID/);
    expect(source, "an optimistic pane's null start must not wipe the Azure choice").toContain('if (!started && azure && !pane.id.startsWith("pane:optimistic-")) {');
  });

  it("lists every pooled Azure resource as a non-pickable member, with a state and no balance of its own (operator 15/12)", () => {
    const quota = (row: ApiProviderAccount) => ({ codex: null, agy: null, claude: null, fetchedAt: 0, api: { data: [row], pagination: { page: 1, pageSize: 100, totalItems: 1, totalPages: 1 } } }) as never;
    const pooled = { ...azure, pooledAccounts: [{ label: "space-oll4-aoai", status: "CONNECTED" }, { label: "space-pir-aoai", status: "EXHAUSTED" }] } as ApiProviderAccount;
    const members = cliAccountAzurePool("cli:codex", quota(pooled))!;
    expect(members.map((member) => [member.name, member.availability.label, member.availability.tone, member.availability.percent])).toEqual([
      ["space-oll4-aoai", "In pool", "ready", null], ["space-pir-aoai", "No credit", "blocked", null]]);
    expect(cliAccountAzurePool("cli:codex", quota(azure))).toBeNull();
    expect(cliAccountAzurePool("cli:claude", quota(pooled))).toBeNull();
  });
});
