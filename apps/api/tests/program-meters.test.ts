import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { GatewayFreeLedger } from "@space/contracts";
import { assemblyAiSeconds, recordAssemblyAi } from "../src/assemblyai-meter.js";
import { createProgramMeters, readProgramMeters, type ProgramMeterDocument } from "../src/nous/program-meters.js";

const day = (leftUsd: number, readAt: string) => JSON.stringify({ readAt,
  credit: { leftUsd, leftEur: 4036.45, expires: "2027-08-04", burnEurPerDay: 43.78, runsOutOn: "2027-02-13", outlastsExpiry: false } });
async function azureDir() {
  const dir = await mkdtemp(join(tmpdir(), "program-meters-"));
  await writeFile(join(dir, "2026-11-12.json"), day(4600, "2026-11-12T12:00:00.000Z"));
  await writeFile(join(dir, "2026-11-13.json"), day(4496.4, "2026-11-13T12:00:00.000Z"));
  await writeFile(join(dir, "notes.txt"), "not a reading");
  return dir;
}
const murfAnswer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
// Cartesia's credits per day: 13/10 is before the plan and never asked for; 13/11 opens the first billing month.
const cartesiaDays = { data: [{ start_ts: "2026-11-13T00:00:00Z", end_ts: "2026-11-14T00:00:00Z", credits: 400_000 }] };
const routed = (cartesia: unknown) => vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("cartesia")
  ? cartesia : { remainingCharacterCount: 50_000_000 }), { status: 200 })) as unknown as typeof fetch;
const now = () => Date.parse("2026-11-13T13:00:00.000Z");

describe("startup program meters", () => {
  it("reads the newest Azure check and Murf's balance as measured Used", async () => {
    const fetcher = routed(cartesiaDays);
    const document = await readProgramMeters({ azureDir: await azureDir(), keys: async () => ({ murf: "test-key", cartesiaAdmin: "admin-key" }), fetch: fetcher, now,
      liveKitSpent: async () => 12.5 });
    const [azure, murf, liveKit, cartesia] = document.entries;
    expect(azure).toMatchObject({ id: "microsoft-for-startups", benefits: [{ what: "Azure credits", used: { value: 503.6, currency: "USD" },
      remaining: { value: 4496.4 }, total: { value: 5000 }, usageAt: "2026-11-13T12:00:00.000Z", validUntil: "2027-08-04" }] });
    expect(azure!.benefits[0]!.notes).toContain("runs out on 2027-02-13");
    // 333,143 characters at $0.03 per 1,000.
    // The registry's own line (name and account), so the reading replaces it instead of adding a second one.
    expect(murf).toMatchObject({ id: "murf-startup-incubator", benefits: [{ what: "Murf API credits (Startup Incubator grant)", account: "crew@spaceapp.dev",
      used: { value: 9.99, text: "$9.99" }, remaining: { value: 1490.01 }, validUntil: "2027-02-03" }] });
    const [murfCall, cartesiaCall] = vi.mocked(fetcher).mock.calls;
    expect(murfCall![1]!.headers).toMatchObject({ "api-key": "test-key" });
    // Murf refuses GEN2 since 12/2026 (HTTP 400 "Possible values: GEN3").
    expect(JSON.parse(String(murfCall![1]!.body))).toMatchObject({ modelVersion: "GEN3" });
    // 400,000 credits at $299 per 8,000,000.
    expect(cartesia).toMatchObject({ id: "cartesia-startup-grant", benefits: [{ used: { value: 14.95 }, total: { value: 3588 }, validUntil: "2027-11-13" }] });
    expect(cartesia!.benefits[0]!.notes).toContain("from 2026-11-13): 400,000 of 8,000,000 credits (5%)");
    expect(String(cartesiaCall![0])).toBe("https://api.cartesia.ai/usage/credits?start_ts=2026-11-13T00%3A00%3A00Z&end_ts=2026-11-13T13%3A00%3A00.000Z&interval=day");
    expect(cartesiaCall![1]!.headers).toMatchObject({ authorization: "Bearer admin-key", "Cartesia-Version": "2026-08-14" });
    expect(liveKit).toMatchObject({ id: "livekit-startup-program", benefits: [{ what: "LiveKit Inference credits", used: { value: 12.5 },
      remaining: { value: 6987.5 }, total: { value: 7000 }, validUntil: "2027-11-07" }] });
  });

  it("leaves out a meter that failed, warns, and keeps the others; no key, no call", async () => {
    const warn = vi.fn();
    const failed = await readProgramMeters({ azureDir: await azureDir(), keys: async () => ({ murf: "test-key", cartesiaAdmin: "admin-key" }), fetch: murfAnswer(401, { error_message: "Invalid value Gen2 for ModelVersion." }), now, warn,
      liveKitSpent: async () => { throw new Error("EACCES"); } });
    expect(failed.entries.map((entry) => entry.id)).toEqual(["microsoft-for-startups"]);
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual(expect.arrayContaining([expect.stringContaining("Murf balance not read: HTTP 401. Invalid value Gen2 for ModelVersion."), expect.stringContaining("Cartesia credits not read: HTTP 401")]));
    const malformed = await readProgramMeters({ azureDir: join(tmpdir(), "program-meters-none"), keys: async () => ({ cartesiaAdmin: "admin-key" }), now, warn,
      fetch: routed({ data: [{ start_ts: "2026-11-13T00:00:00Z", credits: "many" }] }), liveKitSpent: async () => 0 });
    expect(malformed.entries.map((entry) => entry.id)).toEqual(["livekit-startup-program"]);
    const fetcher = murfAnswer(200, {});
    const keyless = await readProgramMeters({ azureDir: join(tmpdir(), "program-meters-none"), keys: async () => ({}), fetch: fetcher, now });
    expect(keyless.entries.map((entry) => entry.id)).toEqual(["livekit-startup-program"]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("prices Civo's charges per 30-day window at list prices, and fails on a product it cannot price", async () => {
    const charges = [{ code: "instance-g4p.xlarge", region: "jkt1", num_hours: 10, size_gb: null }, { code: "volume", region: "fra1", num_hours: 100, size_gb: 500 }];
    const fetcher = vi.fn(async () => new Response(JSON.stringify(charges), { status: 200 })) as unknown as typeof fetch;
    const at = () => Date.parse("2026-12-21T00:00:00.000Z");
    const document = await readProgramMeters({ azureDir: join(tmpdir(), "program-meters-none"), keys: async () => ({ civo: "civo-key" }), fetch: fetcher, now: at, liveKitSpent: async () => 0 });
    // Two windows (18/11–18/12, 18/12–21/12), each 10 h × $1.227781 + 100 h × 500 GB × $0.000149.
    expect(document.entries.find((entry) => entry.id === "civo-for-startups")).toMatchObject({ benefits: [{ what: "Civo cloud credits", account: "space_owner@spaceapp.example",
      used: { value: 39.46 }, total: { value: 10250 }, validUntil: "2027-05-31T23:59:59Z" }] });
    const calls = vi.mocked(fetcher).mock.calls.map((call) => String(call[0]));
    expect(calls).toEqual(["https://api.civo.com/v2/charges?from=2026-11-18T00%3A00%3A00.000Z&to=2026-12-18T00%3A00%3A00.000Z",
      "https://api.civo.com/v2/charges?from=2026-12-18T00%3A00%3A00.000Z&to=2026-12-21T00%3A00%3A00.000Z"]);
    const warn = vi.fn();
    const unpriced = vi.fn(async () => new Response(JSON.stringify([{ code: "instance-g4g.40", region: "lon1", num_hours: 1 }]), { status: 200 })) as unknown as typeof fetch;
    const failed = await readProgramMeters({ azureDir: join(tmpdir(), "program-meters-none"), keys: async () => ({ civo: "civo-key" }), fetch: unpriced, now: at, liveKitSpent: async () => 0, warn });
    expect(failed.entries.map((entry) => entry.id)).toEqual(["livekit-startup-program"]);
    expect(String(warn.mock.calls[0]![0])).toContain("Civo charges not priced: instance-g4g.40@lon1");
  });

  it("reads UpCloud, Fish Audio, Adaption and Make balances and the Gateway's grant spend, and fails on a balance above its start", async () => {
    const answers = (fish: string) => vi.fn(async (url: string) => new Response(JSON.stringify(
      url.includes("upcloud") ? { account: { credits_breakdown: { account_free_credits: { breakdown: [{ free_credits: 74_888.4, free_credits_expire: "2027-11-30T23:59:00Z" }] } } } }
        : url.includes("fish") ? { credit: fish } : url.includes("adaption") ? { estimate: true, id: null, available_credits: 2464.53 }
          : { organization: { centicreditsConsumed: "9817", nextReset: "2027-11-18T05:31:31.372Z", license: { operations: 240_000 } } }), { status: 200 })) as unknown as typeof fetch;
    const dir = await mkdtemp(join(tmpdir(), "program-meters-"));
    await writeFile(join(dir, "dae1e5f08fd9875c91dfff6c55b28978.json"), JSON.stringify({ source: "azure-billing", leftUsd: 4615.73, grantedUsd: 5000, readAt: "2026-11-13T01:40:48.399Z",
      expiresOn: "2027-08-01", subscriptionId: "20512143-7376-4c0f-a846-b3fce99855ad", billingProfileId: "profile", resourceId: "resource" }));
    const row = (provider: string, amount: number, costUsd: number) => ({ provider, granted: { amount, unit: "usd" }, spent: { costUsd } });
    const deps = { azureDir: dir, now, liveKitSpent: async () => 0, keys: async () => ({ upcloud: "u", fishAudio: "f", adaption: "a", make: "m" }),
      gatewayLedger: async () => ({ at: "2026-11-13T13:00:00.000Z", rows: [row("ZAI", 300, 270.58), row("BEDROCK", 10_000, 224.26)] }) as unknown as GatewayFreeLedger };
    const fetcher = answers("359.794156533333");
    const document = await readProgramMeters({ ...deps, fetch: fetcher });
    expect(Object.fromEntries(document.entries.map((entry) => [entry.id, entry.benefits[0]!.used]))).toEqual({
      "livekit-startup-program": { text: "$0.00", value: 0, currency: "USD" }, "upcloud-for-startups": { text: "251.12 EUR", value: 251.12, currency: "EUR" },
      "fish-audio-startup": { text: "$0.21", value: 0.21, currency: "USD" }, "adaption-hackathon-credits": { text: "$17.35", value: 17.35, currency: "USD" },
      "make-startups": { text: "98.17 credits", value: 98.17, currency: "credits" }, "microsoft-founders-hub-nouscloud": { text: "$384.27", value: 384.27, currency: "USD" },
      "zai-startup-program": { text: "$270.58", value: 270.58, currency: "USD" }, "nvidia-partner-aws-10k": { text: "$224.26", value: 224.26, currency: "USD" } });
    // Without `estimate` Adaption would generate a dataset and charge for it.
    const adaptionCall = vi.mocked(fetcher).mock.calls.find((call) => String(call[0]).includes("adaption"));
    expect(JSON.parse(String(adaptionCall![1]!.body))).toMatchObject({ estimate: true });
    const warn = vi.fn();
    const topped = await readProgramMeters({ ...deps, fetch: answers("539.5"), warn });
    // The third claim ($540 in all) is recognised; anything above it is a grant the meter does not know.
    expect(topped.entries.find((entry) => entry.id === "fish-audio-startup")!.benefits[0]).toMatchObject({ total: { value: 540 }, used: { value: 0.5 } });
    const unknown = await readProgramMeters({ ...deps, fetch: answers("700"), warn });
    expect(unknown.entries.map((entry) => entry.id)).not.toContain("fish-audio-startup");
    expect(String(warn.mock.calls[0]![0])).toContain("Fish Audio balance 700 is above its start of 540");
  });

  it("reads each Deepgram credit from its order and its balance, and refuses an Adaption answer that is not an estimate", async () => {
    const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("/purchases")
      ? { orders: [{ order_id: "startup", amount: 15_000, created: "2026-12-17T04:10:39Z", expiration: "2027-12-17T04:10:39Z" }, { order_id: "signup", amount: 200, created: "2026-11-04T06:05:55Z" }] }
      : url.endsWith("/balances") ? { balances: [{ purchase_order_id: "startup", amount: 14_000 }] } : { id: "dataset", available_credits: 2000 }), { status: 200 })) as unknown as typeof fetch;
    const warn = vi.fn();
    const document = await readProgramMeters({ azureDir: join(tmpdir(), "program-meters-none"), keys: async () => ({ deepgram: "d", adaption: "a" }), fetch: fetcher, now, liveKitSpent: async () => 0, warn });
    expect(document.entries.map((entry) => entry.id)).toEqual(["livekit-startup-program", "deepgram-startup-program"]);
    expect(document.entries[1]!.benefits).toMatchObject([{ what: "Deepgram credit of 2026-12-17", used: { value: 1000 }, validUntil: "2027-12-17T04:10:39Z" },
      { what: "Deepgram credit of 2026-11-04", used: { value: 200 }, validUntil: null }]);
    expect(String(warn.mock.calls[0]![0])).toContain("Adaption answered with a dataset");
  });

  it("prices Backblaze's files since its billing page, adds Future AGI's months, reads an unused Canislog as $0, Neon's balance and AssemblyAI from Space's ledger", async () => {
    const at = () => Date.parse("2027-01-22T11:32:00.000Z"); // 30 days after Backblaze's billing page was read
    const answers = (hosts: number) => vi.fn(async (input: string) => { const url = String(input); return new Response(JSON.stringify(
      url.includes("authorize") ? { authorizationToken: "t", apiInfo: { storageApi: { apiUrl: "https://b2.test", allowed: { buckets: [{ id: "bucket" }] } } } }
      : url.includes("startFileName=second") ? { files: [{ contentLength: 2e12, uploadTimestamp: at() - 15 * 86_400_000 }], nextFileName: null }
      : url.includes("b2.test") ? { files: [{ contentLength: 1e12, uploadTimestamp: 0 }], nextFileName: "second" }
      : url.includes("datadoghq") ? { usage: [{ date: "2026-12" }], agent_host_top99p_sum: hosts, rum_agg_sum: null }
      : url.includes("neon.tech") ? { credit_balance: { balance_cents: 24_050 } }
      : { result: { total_estimated_cost: 1.25 } }), { status: 200 }); }) as unknown as typeof fetch;
    const ledger = join(await mkdtemp(join(tmpdir(), "assemblyai-")), "ledger.log");
    expect(await assemblyAiSeconds(ledger)).toBe(0);
    await recordAssemblyAi(3000, ledger); await recordAssemblyAi(4200, ledger);
    const deps = { azureDir: join(tmpdir(), "program-meters-none"), now: at, liveKitSpent: async () => 0, assemblyAiSeconds: () => assemblyAiSeconds(ledger),
      keys: async () => ({ backblaze: "id:key", datadog: "d", futureAgi: "api:secret", neon: "n", assemblyai: "a" }) };
    const fetcher = answers(0);
    const document = await readProgramMeters({ ...deps, fetch: fetcher });
    // 1 TB for the whole month and 2 TB for half of it: $13.90 above the billing page's $46.64.
    expect(Object.fromEntries(document.entries.map((entry) => [entry.id, entry.benefits[0]!.used.value]))).toEqual({ "livekit-startup-program": 0,
      "backblaze-flamethrower": 60.54, "datadog-for-startups": 0, "future-agi-startup-program": 2.5, "neon-oss-sponsorship": 9.5, "assemblyai-startup-program": 0.62 });
    expect(vi.mocked(fetcher).mock.calls.find((call) => String(call[0]).includes("futureagi"))![1]!.headers).toEqual({ "x-api-key": "api", "x-secret-key": "secret" });
    const warn = vi.fn();
    const used = await readProgramMeters({ ...deps, fetch: answers(3), warn });
    expect(used.entries.map((entry) => entry.id)).not.toContain("datadog-for-startups");
    expect(String(warn.mock.calls[0]![0])).toContain("Canislog use not priced: agent_host_top99p_sum");
  });

  it("reads every 6 hours and lays its lines on again after a data file rewrote them", async () => {
    let at = 0;
    const document: ProgramMeterDocument = { generatedAt: "2026-11-13T00:00:00.000Z", entries: [] };
    const read = vi.fn(async () => document);
    const importUsage = vi.fn(async () => ({ problems: [] as string[], missing: [] as string[] }));
    const lay = createProgramMeters({ importUsage, read, now: () => at });
    await lay([]);
    expect([read.mock.calls.length, importUsage.mock.calls.length]).toEqual([1, 1]);
    at = 60_000; await lay([{ page: "usage" }]);
    expect([read.mock.calls.length, importUsage.mock.calls.length]).toEqual([1, 1]);
    at = 120_000; await lay([{ page: "approved" }, { page: "usage" }]);
    expect([read.mock.calls.length, importUsage.mock.calls.length]).toEqual([1, 2]);
    at = 6 * 3_600_000; await lay([]);
    expect([read.mock.calls.length, importUsage.mock.calls.length]).toEqual([2, 3]);
  });

  it("stays quiet about a program this install does not have, and warns the rest", async () => {
    const warn = vi.fn();
    const document: ProgramMeterDocument = { generatedAt: "2026-11-22T00:00:00.000Z", entries: [] };
    const importUsage = vi.fn(async () => ({ problems: ["murf-startup-incubator: benefits: Required"], missing: ["livekit-startup-program"] }));
    await createProgramMeters({ importUsage, read: async () => document, now: () => 0, warn })([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect((warn.mock.calls[0]![0] as Error).message).toBe("murf-startup-incubator: benefits: Required");
  });
});
