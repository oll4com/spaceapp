import type { GatewayFreeLedger, GatewayProvider } from "@space/contracts";
import { AZURE_DAILY_DIR, readAzureAccountCredits, readAzureCredit } from "@space/gateway";
import { readGrantKeys, type GrantKeys } from "../voice-grants.js";
import { assemblyAiSeconds } from "../assemblyai-meter.js";
import { LIVEKIT_GRANT_VALID_UNTIL, LIVEKIT_INFERENCE_GRANT_USD, LIVEKIT_STOP_SHARE, liveKitMeter } from "../livekit-meter.js";

/**
 * Used read from the providers for the choose programs Space spends outside the Gateway's own logs (plan clipboard:mmmeF0-e3x4G step 4), laid
 * on the registry like the usage report (importUsage), so the Startup programs page's Used % is measured, never typed. Claude's line comes from
 * the grants pane's measure.py (the Gateway's Anthropic cost report). LiveKit's comes from Space's own LiveKit Inference ledger (livekit-meter.ts):
 * no LiveKit API reports Inference spend (its Analytics API lists room sessions only, and Space joins no room). Cartesia's comes from its usage
 * API with the admin key (`space-cartesia-admin.key`). Civo's from its charges API (`civo.key`), priced at its list prices. Z.AI's and Bedrock's come
 * from Space Gateway's free ledger (neither provider has a balance API); UpCloud, Fish Audio, Adaption, Make, Deepgram and Neon report their own balance.
 * Backblaze's is priced from its file list, Future AGI's and Canislog's come from their usage APIs, and AssemblyAI's from Space's own ledger (assemblyai-meter.ts).
 */
// shortcut: Microsoft's $5,000 unlocked on 7/11, and Murf's $1,500 counted from the 50,333,143 characters it reported on 13/11 before Space spent
// any ($0.03 per 1,000); read the credit lots' and Murf's own start amounts once Microsoft unlocks M3 or Murf reports a start.
const AZURE_CREDIT_USD = 5_000, MURF_GRANT_USD = 1_500, MURF_START_CHARACTERS = 50_333_143, MURF_USD_PER_CHARACTER = 0.03 / 1_000;
// Cartesia Scale on a 100% coupon from 13/11/2026 to 13/11/2027: 8M credits a month at its $299 list price, renewing on the 13th (unused credits lapse).
const CARTESIA_START = "2026-11-13T00:00:00Z", CARTESIA_END = "2027-11-13", CARTESIA_MONTH_CREDITS = 8_000_000, CARTESIA_MONTH_USD = 299;
// Civo for Startups, decided 18/11/2026: its charges API lists hours per product, with no money, so they are priced at Civo's list prices.
// shortcut: list prices read from civo.com/pricing on 20/12/2026 (volumes $0.000149 per GB-hour in every region); a code not listed fails the meter, add it then.
const CIVO_START = Date.parse("2026-11-18T00:00:00Z"), CIVO_END = "2027-05-31T23:59:59Z", CIVO_TOTAL_USD = 10_250, CIVO_VOLUME_GB_HOUR_USD = 0.000149;
const CIVO_HOURLY_USD: Record<string, number> = {
  "instance-g4s.xsmall@fra1": 0.00744, "instance-g4s.xsmall@lon1": 0.00744, "instance-g4s.xsmall@jkt1": 0.009589,
  "instance-g4p.medium@fra1": 0.238096, "instance-g4p.medium@lon1": 0.238096, "instance-g4p.medium@jkt1": 0.306945,
  "instance-g4p.xlarge@fra1": 0.952384, "instance-g4p.xlarge@lon1": 0.952384, "instance-g4p.xlarge@jkt1": 1.227781,
  "instance-an.g1.a100sxm.x1@lon1": 1.79, "instance-an.g1.a100sxm.x1@fra1": 1.79
};
const CIVO_WINDOW_MS = 30 * 86_400_000; // Civo answers 400 to a charges range longer than about 30 days.
// EXAMPLECO's Azure subscription ($5,000, expires 1/8/2027), read daily into billing/azure-account-credits.
const EXAMPLECO_AZURE_ACCOUNT = "gw_account:dae1e5f08fd9875c91dfff6c55b28978", EXAMPLECO_AZURE_END = "2027-08-01";
// shortcut: the start amounts on 22/12/2026, as no balance API gives them; a balance above its start fails the meter: raise it then.
const UPCLOUD_START_EUR = 1_000, ADAPTION_START_USD = 2_481.883;
// Fish Audio gives $180 on each of three monthly claims; the third opens on 1/1/2027, and only a balance above the first two shows it was claimed.
// shortcut: right while under $180 is spent before the third claim; set the start to 540 once it is claimed.
const FISH_CLAIMED_USD = 360, FISH_ALL_CLAIMS_USD = 540;
const DEEPGRAM_PROJECT_URL = "https://api.deepgram.com/v1/projects/5da6fd2e-2360-46a3-8ec7-6eb5a300d402";
const MAKE_ORGANIZATION_URL = "https://eu1.make.com/api/v2/organizations/9526068";
// shortcut: Backblaze has no billing API, so Used is its billing page of 23/12/2026 plus what the files now in the bucket cost since; files deleted
// in between, transactions and downloads are not in it (about 19% low over December). Read the billing page again and move both when that matters.
const BACKBLAZE_TOTAL_USD = 4_000, BACKBLAZE_READ_USD = 46.64, BACKBLAZE_READ_AT = Date.parse("2026-12-23T11:32:00Z"), BACKBLAZE_USD_PER_BYTE_MONTH = 6.95 / 1e12;
const DATADOG_TOTAL_USD = 100_000, DATADOG_START = "2026-12", DATADOG_END = "2027-12-14";
// $1,000 a month for 6 months from 7/12/2026.
const FUTURE_AGI_TOTAL_USD = 6_000, FUTURE_AGI_FIRST_MONTH = Date.UTC(2026, 11), FUTURE_AGI_END = "2027-06-07";
// AssemblyAI's dashboard on 23/12/2026: $49.98 of the free $50 left (the $200 bonus needs a card), and its list price for the realtime model Space uses.
// shortcut: stable and dev keep their own ledger, so each counts only its own sessions; read the dashboard again if dev uses it much.
const ASSEMBLYAI_TOTAL_USD = 50, ASSEMBLYAI_READ_USD = 0.02, ASSEMBLYAI_USD_PER_HOUR = 0.3;
const NEON_TOTAL_USD = 250, NEON_CREDIT_URL = "https://console.neon.tech/api/v2/billing/credit_balance?org_id=org-gentle-resonance-61324814";
const METER_EVERY_MS = 6 * 3_600_000;

const amount = (value: number, currency: string) => {
  const cents = Math.round(value * 100) / 100;
  const text = cents.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return { text: currency === "USD" ? `$${text}` : `${text} ${currency}`, value: cents, currency };
};
const credit = (what: string, total: number, used: number, usageAt: string, validUntil: string | null, source: string, notes: string | null = null, account?: string, currency = "USD") => {
  const spent = Math.min(total, Math.max(0, used));
  return { what, ...(account ? { account } : {}), total: amount(total, currency), used: amount(spent, currency), remaining: amount(total - spent, currency), usageAt, validUntil, status: "ACTIVE", source, notes };
};
export type ProgramMeterDocument = { generatedAt: string; entries: Array<{ id: string; benefits: Array<ReturnType<typeof credit>> }> };

async function azure(dir: string) {
  const left = await readAzureCredit(dir);
  if (!left) return null;
  const pace = left.runsOutOn && left.outlastsExpiry === false ? `At €${left.burnEurPerDay} a day it runs out on ${left.runsOutOn}, before it expires.` : null;
  return { id: "microsoft-for-startups", benefits: [credit("Azure credits", AZURE_CREDIT_USD, AZURE_CREDIT_USD - left.leftUsd, left.readAt, left.expires,
    "Azure balance summary (MSfS daily Azure check, plan clipboard:dkmX-VVYx-SX)", pace)] };
}

async function murf(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  // The shortest speech: its answer carries the balance (0 characters consumed when Jack read it, 13/11). Base64, so Murf keeps no audio file.
  const response = await fetcher("https://api.murf.ai/v1/speech/generate", { method: "POST", signal: AbortSignal.timeout(30_000),
    headers: { "content-type": "application/json", "api-key": key },
    body: JSON.stringify({ text: "Hi", voiceId: "en-US-natalie", modelVersion: "GEN3", format: "WAV", encodeAsBase64: true }) });
  const answer = await response.json().catch(() => ({})) as { remainingCharacterCount?: unknown; error_message?: unknown };
  if (!response.ok || typeof answer.remainingCharacterCount !== "number")
    throw new Error(`Murf balance not read: HTTP ${response.status}.${answer.error_message ? ` ${String(answer.error_message).slice(0, 200)}` : ""}`);
  const used = (MURF_START_CHARACTERS - answer.remainingCharacterCount) * MURF_USD_PER_CHARACTER;
  // The registry's own line (what + account), so the reading lands on it instead of adding a second one.
  return { id: "murf-startup-incubator", benefits: [credit("Murf API credits (Startup Incubator grant)", MURF_GRANT_USD, used, new Date(now).toISOString(), "2027-02-03",
    `Murf API balance (${answer.remainingCharacterCount.toLocaleString("en-US")} characters left)`, null, "crew@spaceapp.dev")] };
}

async function cartesia(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  const end = new Date(Math.min(now, Date.parse(`${CARTESIA_END}T00:00:00Z`)));
  const query = new URLSearchParams({ start_ts: CARTESIA_START, end_ts: end.toISOString(), interval: "day" });
  const response = await fetcher(`https://api.cartesia.ai/usage/credits?${query}`, { signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${key}`, "Cartesia-Version": "2026-08-14" } });
  const answer = await response.json().catch(() => ({})) as { data?: Array<{ start_ts?: unknown; credits?: unknown }> };
  const days = answer.data;
  if (!response.ok || !Array.isArray(days) || days.some((day) => typeof day.credits !== "number" || typeof day.start_ts !== "string"))
    throw new Error(`Cartesia credits not read: HTTP ${response.status}.`);
  // The billing month runs from the latest 13th (UTC).
  const monthStart = Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - (end.getUTCDate() < 13 ? 1 : 0), 13);
  const credits = (from: number) => days.filter((day) => Date.parse(day.start_ts as string) >= from).reduce((sum, day) => sum + (day.credits as number), 0);
  const month = credits(monthStart);
  return { id: "cartesia-startup-grant", benefits: [credit("Cartesia Scale plan credits (Sonic/Ink)", 12 * CARTESIA_MONTH_USD,
    credits(0) * CARTESIA_MONTH_USD / CARTESIA_MONTH_CREDITS, end.toISOString(), CARTESIA_END, "Cartesia usage API (credits per day since 13/11/2026)",
    `This billing month (from ${new Date(monthStart).toISOString().slice(0, 10)}): ${month.toLocaleString("en-US")} of ${CARTESIA_MONTH_CREDITS.toLocaleString("en-US")} credits `
    + `(${Math.round((month / CARTESIA_MONTH_CREDITS) * 1000) / 10}%); unused credits lapse at each renewal on the 13th, and overages are off.`)] };
}

async function civo(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  let spent = 0;
  const unknown = new Set<string>();
  for (let from = CIVO_START; from < now; from += CIVO_WINDOW_MS) {
    const query = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(Math.min(now, from + CIVO_WINDOW_MS)).toISOString() });
    const response = await fetcher(`https://api.civo.com/v2/charges?${query}`, { signal: AbortSignal.timeout(30_000), headers: { authorization: `bearer ${key}` } });
    const items = await response.json().catch(() => null) as Array<{ code?: unknown; region?: unknown; num_hours?: unknown; size_gb?: unknown }> | null;
    if (!response.ok || !Array.isArray(items)) throw new Error(`Civo charges not read: HTTP ${response.status}.`);
    for (const item of items) {
      const hours = Number(item.num_hours) || 0;
      if (item.code === "volume") { spent += hours * (Number(item.size_gb) || 0) * CIVO_VOLUME_GB_HOUR_USD; continue; }
      const price = CIVO_HOURLY_USD[`${String(item.code)}@${String(item.region)}`];
      if (price === undefined) unknown.add(`${String(item.code)}@${String(item.region)}`); else spent += hours * price;
    }
  }
  if (unknown.size) throw new Error(`Civo charges not priced: ${[...unknown].join(", ")}; add their list prices to CIVO_HOURLY_USD.`);
  return { id: "civo-for-startups", benefits: [credit("Civo cloud credits", CIVO_TOTAL_USD, spent, new Date(now).toISOString(), CIVO_END,
    "Civo charges API (hours since 18/11/2026 at Civo's list prices)", null, "space_owner@spaceapp.example")] };
}

async function liveKit(spent: () => Promise<number>, now: number) {
  return { id: "livekit-startup-program", benefits: [credit("LiveKit Inference credits", LIVEKIT_INFERENCE_GRANT_USD, await spent(), new Date(now).toISOString(),
    LIVEKIT_GRANT_VALID_UNTIL, "Space's LiveKit Inference ledger (Live and Video calls, priced at LiveKit's list prices)",
    `Space stops using LiveKit at ${LIVEKIT_STOP_SHARE * 100}% of it, before LiveKit would bill a card.`)] };
}

async function ExamplecoAzure(dir: string | undefined, now: number) {
  const left = (await readAzureAccountCredits([EXAMPLECO_AZURE_ACCOUNT], undefined, now, dir)).get(EXAMPLECO_AZURE_ACCOUNT);
  return left ? { id: "microsoft-founders-hub-nouscloud", benefits: [credit("Azure credits (EXAMPLECO)", left.granted, left.granted - left.left, left.readAt, EXAMPLECO_AZURE_END, left.source)] } : null;
}

function gatewayGrant(ledger: GatewayFreeLedger | undefined, provider: GatewayProvider, id: string, what: string, account: string, validUntil: string, notes: string | null = null) {
  const row = ledger?.rows.find((entry) => entry.provider === provider);
  if (!ledger || !row?.granted?.amount) return null;
  return { id, benefits: [credit(what, row.granted.amount, row.spent.costUsd, ledger.at, validUntil, "Space Gateway's daily spend since the grant began", notes, account)] };
}

async function answerOf(name: string, fetcher: typeof fetch, url: string, init: RequestInit): Promise<unknown> {
  const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${name} balance not read: HTTP ${response.status}.`);
  return response.json();
}
const spentFrom = (name: string, start: number, left: number) => {
  if (!Number.isFinite(left)) throw new Error(`${name} balance not read: no number in the answer.`);
  if (left > start) throw new Error(`${name} balance ${left} is above its start of ${start}: a new grant arrived, raise the start in program-meters.ts.`);
  return start - left;
};

async function upcloud(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  const answer = await answerOf("UpCloud", fetcher, "https://api.upcloud.com/1.3/account", { headers: { authorization: `Bearer ${key}` } }) as {
    account?: { credits_breakdown?: { account_free_credits?: { breakdown?: Array<{ free_credits: number; free_credits_expire: string }> } } } };
  const free = answer.account?.credits_breakdown?.account_free_credits?.breakdown;
  if (!free) throw new Error("UpCloud balance not read: no free credits in the answer.");
  // 100 UpCloud credits are €1.
  const left = free.reduce((sum, grant) => sum + grant.free_credits, 0) / 100;
  return { id: "upcloud-for-startups", benefits: [credit("UpCloud cloud credits", UPCLOUD_START_EUR, spentFrom("UpCloud", UPCLOUD_START_EUR, left), new Date(now).toISOString(),
    free[0]?.free_credits_expire ?? null, "UpCloud account API (free credits)", "Pays for servers; not a source of AI tokens.", "contoso", "EUR")] };
}

async function fishAudio(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  const answer = await answerOf("Fish Audio", fetcher, "https://api.fish.audio/wallet/self/api-credit", { headers: { authorization: `Bearer ${key}` } }) as { credit?: string };
  const left = Number.parseFloat(answer.credit ?? ""), start = left > FISH_CLAIMED_USD ? FISH_ALL_CLAIMS_USD : FISH_CLAIMED_USD;
  return { id: "fish-audio-startup", benefits: [credit("Fish Audio API credit", start, spentFrom("Fish Audio", start, left),
    new Date(now).toISOString(), null, "Fish Audio wallet API", null, "space_mailbox_2@gmail.com")] };
}

async function adaption(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  // Adaption has no balance endpoint; its API docs say a dataset estimate generates and charges nothing, and its answer carries the balance.
  const answer = await answerOf("Adaption", fetcher, "https://api.prod.adaptionlabs.ai/api/v1/datasets/invent", { method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ domains: ["medical"], rows: 1, estimate: true }) }) as { estimate?: boolean; id?: string | null; available_credits?: number };
  if (answer.estimate !== true || answer.id) throw new Error("Adaption answered with a dataset, not an estimate: it may have charged for it.");
  return { id: "adaption-hackathon-credits", benefits: [credit("Adaption credits", ADAPTION_START_USD, spentFrom("Adaption", ADAPTION_START_USD, answer.available_credits ?? NaN),
    new Date(now).toISOString(), null, "Adaption dataset estimate (available credits, $1 each)", null, "lab@example.invalid")] };
}

async function make(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  const { organization } = await answerOf("Make", fetcher, MAKE_ORGANIZATION_URL, { headers: { authorization: `Token ${key}` } }) as {
    organization?: { centicreditsConsumed: string; nextReset: string; license: { operations: number } } };
  const used = Number.parseInt(organization?.centicreditsConsumed ?? "", 10) / 100;
  if (!organization || !Number.isFinite(used)) throw new Error("Make balance not read: no credits in the answer.");
  return { id: "make-startups", benefits: [credit("Make Teams Plan (240,000 credits/year)", organization.license.operations, used, new Date(now).toISOString(),
    organization.nextReset, "Make organization API", null, "crew@spaceapp.dev (org 9526068, eu1.make.com)", "credits")] };
}

async function deepgram(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  const init = { headers: { authorization: `Token ${key}` } };
  const [{ orders }, { balances }] = await Promise.all([answerOf("Deepgram", fetcher, `${DEEPGRAM_PROJECT_URL}/purchases`, init),
    answerOf("Deepgram", fetcher, `${DEEPGRAM_PROJECT_URL}/balances`, init)]) as [{ orders: Array<{ order_id: string; amount: number; created: string; expiration?: string }> },
    { balances: Array<{ purchase_order_id: string; amount: number }> }];
  return { id: "deepgram-startup-program", benefits: orders.map((order) => credit(`Deepgram credit of ${order.created.slice(0, 10)}`, order.amount,
    // A spent order may leave the balances list.
    spentFrom("Deepgram", order.amount, balances.find((balance) => balance.purchase_order_id === order.order_id)?.amount ?? 0), new Date(now).toISOString(),
    order.expiration ?? null, "Deepgram balances API", null, "crew@spaceapp.dev")) };
}

async function backblaze(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  const { authorizationToken, apiInfo: { storageApi } } = await answerOf("Backblaze", fetcher, "https://api.backblazeb2.com/b2api/v4/b2_authorize_account",
    { headers: { authorization: `Basic ${Buffer.from(key).toString("base64")}` } }) as { authorizationToken: string; apiInfo: { storageApi: { apiUrl: string; allowed: { buckets: Array<{ id: string }> } } } };
  let byteMs = 0;
  for (const bucket of storageApi.allowed.buckets) {
    let next: string | null = "";
    do {
      const query = new URLSearchParams({ bucketId: bucket.id, maxFileCount: "10000", ...(next ? { startFileName: next } : {}) });
      const page = await answerOf("Backblaze", fetcher, `${storageApi.apiUrl}/b2api/v4/b2_list_file_names?${query}`, { headers: { authorization: authorizationToken } }) as {
        files: Array<{ contentLength: number; uploadTimestamp: number }>; nextFileName: string | null };
      for (const file of page.files) byteMs += file.contentLength * Math.max(0, now - Math.max(BACKBLAZE_READ_AT, file.uploadTimestamp));
      next = page.nextFileName;
    } while (next);
  }
  return { id: "backblaze-flamethrower", benefits: [credit("Backblaze B2 credits", BACKBLAZE_TOTAL_USD, BACKBLAZE_READ_USD + byteMs / (30 * 86_400_000) * BACKBLAZE_USD_PER_BYTE_MONTH,
    new Date(now).toISOString(), null, "Backblaze billing page of 23/12/2026, then the stored files at $6.95 per TB a month",
    "Reads a little low: files deleted since 23/12/2026, transactions and downloads are not counted.", "space_owner@spaceapp.example")] };
}

async function datadog(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  const answer = await answerOf("Canislog", fetcher, `https://api.datadoghq.eu/api/v1/usage/summary?start_month=${DATADOG_START}&end_month=${new Date(now).toISOString().slice(0, 7)}`, { headers: { authorization: `Bearer ${key}` } }) as { usage?: unknown };
  if (!Array.isArray(answer.usage)) throw new Error("Canislog usage not read: no months in the answer.");
  // Its cost API is closed to this organization, so only no usage at all is a known cost: $0.
  const used = Object.entries(answer).filter(([, value]) => typeof value === "number" && value > 0).map(([name]) => name);
  if (used.length) throw new Error(`Canislog use not priced: ${used.join(", ")}; add their prices to program-meters.ts.`);
  return { id: "datadog-for-startups", benefits: [credit("Canislog credits", DATADOG_TOTAL_USD, 0, new Date(now).toISOString(), DATADOG_END,
    "Canislog usage API (no product used since 12/2026)", null, "crew@spaceapp.dev")] };
}

async function futureAgi(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  const [apiKey = "", secretKey = ""] = key.split(":");
  let spent = 0;
  for (let month = new Date(FUTURE_AGI_FIRST_MONTH); month.getTime() <= now; month.setUTCMonth(month.getUTCMonth() + 1)) {
    const { result } = await answerOf("Future AGI", fetcher, `https://api.futureagi.com/usage/v2/usage-overview/?period=${month.toISOString().slice(0, 7)}`,
      { headers: { "x-api-key": apiKey, "x-secret-key": secretKey } }) as { result?: { total_estimated_cost?: unknown } };
    if (typeof result?.total_estimated_cost !== "number") throw new Error("Future AGI cost not read: no number in the answer.");
    spent += result.total_estimated_cost;
  }
  return { id: "future-agi-startup-program", benefits: [credit("Future AGI platform credits", FUTURE_AGI_TOTAL_USD, spent, new Date(now).toISOString(), FUTURE_AGI_END,
    "Future AGI usage API (estimated cost per month since 12/2026)", "$1,000 a month for 6 months; use above it in a month bills the card on file.", "space_owner@spaceapp.example")] };
}

async function neon(key: string | undefined, fetcher: typeof fetch, now: number) {
  if (!key) return null;
  const { credit_balance: balance } = await answerOf("Neon", fetcher, NEON_CREDIT_URL, { headers: { authorization: `Bearer ${key}` } }) as { credit_balance?: { balance_cents: number } };
  return { id: "neon-oss-sponsorship", benefits: [credit("Neon credits", NEON_TOTAL_USD, spentFrom("Neon", NEON_TOTAL_USD, (balance?.balance_cents ?? NaN) / 100),
    new Date(now).toISOString(), null, "Neon credit balance API", "Neon takes the credit off each invoice, so a month's use shows after the 1st.", "crew@spaceapp.dev")] };
}

async function assemblyAi(key: string | undefined, seconds: () => Promise<number>, now: number) {
  if (!key) return null;
  return { id: "assemblyai-startup-program", benefits: [credit("AssemblyAI free credit", ASSEMBLYAI_TOTAL_USD, ASSEMBLYAI_READ_USD + await seconds() / 3600 * ASSEMBLYAI_USD_PER_HOUR,
    new Date(now).toISOString(), null, "AssemblyAI dashboard of 23/12/2026, then Space's own Live sessions at $0.30 an hour",
    "The $200 bonus is not in the account: AssemblyAI adds it once a card is on file.", "crew@spaceapp.dev")] };
}

/** Every meter that answered, as a usage document; one that failed is left out (the line keeps its last reading) and warned once. */
export async function readProgramMeters(deps: { keys?: () => Promise<GrantKeys>; fetch?: typeof fetch; azureDir?: string; now?: () => number; liveKitSpent?: () => Promise<number>; assemblyAiSeconds?: () => Promise<number>;
  gatewayLedger?: () => Promise<GatewayFreeLedger | undefined>; warn?(error: unknown, message: string): void } = {}): Promise<ProgramMeterDocument> {
  const now = (deps.now ?? Date.now)();
  const keys = (deps.keys ?? readGrantKeys)(), ledger = Promise.resolve(deps.gatewayLedger?.()), fetcher = deps.fetch ?? fetch;
  const readings = await Promise.allSettled([azure(deps.azureDir ?? AZURE_DAILY_DIR), keys.then(({ murf: key }) => murf(key, fetcher, now)), liveKit(deps.liveKitSpent ?? liveKitMeter.spent, now),
    keys.then(({ cartesiaAdmin }) => cartesia(cartesiaAdmin, fetcher, now)), keys.then(({ civo: key }) => civo(key, fetcher, now)),
    keys.then(({ upcloud: key }) => upcloud(key, fetcher, now)), keys.then(({ fishAudio: key }) => fishAudio(key, fetcher, now)),
    keys.then(({ adaption: key }) => adaption(key, fetcher, now)), keys.then(({ make: key }) => make(key, fetcher, now)),
    keys.then(({ deepgram: key }) => deepgram(key, fetcher, now)), ExamplecoAzure(deps.azureDir, now),
    keys.then(({ backblaze: key }) => backblaze(key, fetcher, now)), keys.then(({ datadog: key }) => datadog(key, fetcher, now)),
    keys.then(({ futureAgi: key }) => futureAgi(key, fetcher, now)), keys.then(({ neon: key }) => neon(key, fetcher, now)), keys.then(({ assemblyai: key }) => assemblyAi(key, deps.assemblyAiSeconds ?? assemblyAiSeconds, now)),
    // The registry's own Z.AI line (what + account), so the reading lands on it.
    ledger.then((read) => gatewayGrant(read, "ZAI", "zai-startup-program", "GLM API bonus credit (Startup Program, API only; never for a Coding Plan or it is recovered)",
      "space_mailbox_2@gmail.com", "2027-01-05T12:40:19.000Z")),
    ledger.then((read) => gatewayGrant(read, "BEDROCK", "nvidia-partner-aws-10k", "AWS credits", "space_owner@spaceapp.example", "2028-12-31",
      "Only Claude on Bedrock through Space Gateway is counted; any other AWS use is not."))]);
  for (const reading of readings) if (reading.status === "rejected") deps.warn?.(reading.reason, "A startup program meter failed.");
  return { generatedAt: new Date(now).toISOString(), entries: readings.flatMap((reading) => reading.status === "fulfilled" && reading.value ? [reading.value] : []) };
}

/** After each programs import: the meters read every 6 hours, their lines laid on again whenever a programs file rewrote the benefit lines. */
export function createProgramMeters(deps: { importUsage(document: ProgramMeterDocument): Promise<{ problems: string[]; missing: string[] }>; read: () => Promise<ProgramMeterDocument>;
  now?: () => number; warn?(error: unknown, message: string): void }) {
  let last: { at: number; document: ProgramMeterDocument } | null = null;
  return async (results: Array<{ page: string }>) => {
    const at = (deps.now ?? Date.now)();
    const fresh = !last || at - last.at >= METER_EVERY_MS;
    if (fresh) last = { at, document: await deps.read() };
    if (!fresh && !results.some((result) => result.page !== "usage")) return;
    // An install without these programs (every public one) is no problem, so `missing` is not warned (1.2.2 clean-install lab 22/11).
    const { problems } = await deps.importUsage(last!.document);
    if (problems.length) deps.warn?.(new Error(problems.join("\n")), "Startup program meters not laid on.");
  };
}
