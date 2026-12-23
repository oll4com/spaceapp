import { NOUS_BEDROCK_DAILY_TOKENS, NOUS_CLAUDE_MODELS, nousModelLabel, tokenUsageTotal } from "@space/contracts";
import { rankedFreePools } from "@space/gateway";
import { managedBox } from "../app-version.js";
import { CLAUDE_CLI_WRAPPER } from "../cli-auth-transfer.js";
import { createNousProviderCatalog } from "./providers.js";
import { gatewayRefusalCode } from "./gateway-refusal.js";
import { createSpaceRouter, type SpaceRouter } from "./space-provider.js";
import { publicHost } from "./turn-runner.js";
import type { NousWiringOptions } from "./wiring-options.js";

/** `bedrockCaps`: the read owners' settings `bedrockDailyTokens`; Bedrock use counts for the whole instance, so the lowest holds (one owner in practice). */
export function createNousProviderRouting({ config, ops }: Pick<NousWiringOptions, "config" | "ops">, bedrockCaps: () => Array<number | undefined> = () => []) {
  const bedrockCap = () => {
    const caps = bedrockCaps().map((cap) => cap ?? NOUS_BEDROCK_DAILY_TOKENS);
    return caps.length ? Math.min(...caps) : NOUS_BEDROCK_DAILY_TOKENS;
  };
  const providerHost = publicHost(config);
  const admin = ops?.gatewayAdmin;
  // Keep the Claude budget and provider order on the same short-lived Gateway status read.
  let gatewayStatus: { at: number; value: Promise<Awaited<ReturnType<NonNullable<NonNullable<typeof ops>["gateway"]>>> | null> } | null = null;
  const readGatewayStatus = () => {
    if (!gatewayStatus || Date.now() - gatewayStatus.at > 15_000) {
      gatewayStatus = { at: Date.now(), value: ops?.gateway?.().catch(() => null) ?? Promise.resolve(null) };
    }
    return gatewayStatus.value;
  };
  // Nous's own Bedrock requests (project nous, nous-operator, nous-helper) since 00:00 UTC, read at most once a minute.
  let bedrockUsed: { at: number; value: Promise<number> } | null = null;
  const projectUsage = admin?.projectUsage;
  const bedrockToday = projectUsage && !providerHost ? async () => {
    if (!bedrockUsed || Date.now() - bedrockUsed.at > 60_000) {
      const since = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
      bedrockUsed = { at: Date.now(), value: projectUsage(since, new Date(Date.now() + 60_000).toISOString(), "UTC")
        // format: id-prefix
        .then((rows) => rows.filter((row) => row.provider === "BEDROCK" && /^nous(?:-|$)/.test(row.project)).reduce((sum, row) => sum + tokenUsageTotal(row), 0)) };
      bedrockUsed.value.catch(() => { bedrockUsed = null; });
    }
    return { used: await bedrockUsed.value, cap: bedrockCap() };
  } : undefined;
  const providerCatalog = createNousProviderCatalog({
    ...(ops?.gateway && !providerHost ? {
      providerOrder: async () => {
        const status = await readGatewayStatus();
        if (!status) throw new Error("Space Gateway status is unavailable.");
        return status.settings.providerOrder;
      },
      apiBudget: async () => (await readGatewayStatus())?.apiBudget ?? null,
      freePools: () => rankedFreePools()
    } : {}),
    cooling: (route) => spaceRouter.cooling(route),
    bedrockToday,
    listAccounts: providerHost ? async () => ({ data: await providerHost.status(CLAUDE_CLI_WRAPPER).then((status) => status === "READY"
      ? [{ provider: "CLAUDE", status: "ACTIVE", planType: "public" }] : [], () => []) })
      : admin ? () => admin.listAccounts() : undefined,
    azureCatalog: !providerHost && admin?.gatewayAdmin ? async () => {
      const result = await admin.gatewayAdmin?.("/__space-gateway/admin/nous-models/azure");
      if (result?.status !== 200) throw new Error("Azure OpenAI is unavailable for Nous.");
      return result.body;
    } : undefined,
    publicCredentialHost: config.publicDistribution === true,
    nousCloudBox: managedBox(config),
    // The public credential container has no model-list protocol yet; preserve its existing supported Claude choices.
    ...(providerHost ? { modelLoaders: { claude: async () => NOUS_CLAUDE_MODELS.map((id) => ({ id, label: nousModelLabel(id), efforts: ["low", "medium", "high", "xhigh", "max"] })) } } : {})
  });
  const spaceRouter: SpaceRouter = createSpaceRouter({ routes: () => providerCatalog.routes(),
    ...(admin?.turnRequestLogs && !providerHost ? { refusalCode: gatewayRefusalCode(admin.turnRequestLogs) } : {}) });
  return { providerCatalog, spaceRouter, readGatewayStatus };
}
