import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { SPACE_INSTALL_ROOT } from "@space/contracts";
import { claudeTextRead, rememberReads } from "../claude-text-read.js";
import type { SpaceApiConfig } from "../config.js";
import { classifierOf, createTextReader } from "../text-classifier.js";
import { EXPIRING_CODE_QUESTION, readsAs, SPACEAPP_PLAN_QUESTION } from "./held-once-reads.js";

/** Nous's typed readings of texts. `kept` holds its answers on disk: the Score and every push ask the same text again. */
export function nousReads(config: Parameters<typeof claudeTextRead>[0] & Partial<Pick<SpaceApiConfig, "codexLbBaseUrl" | "codexLbKeyFile">>) {
  const read = createTextReader({ baseUrl: config.codexLbBaseUrl, keyFile: config.codexLbKeyFile, fallback: claudeTextRead(config) });
  const readKept = rememberReads(read, join(config.browserEvidenceArtifactRoot ?? `${SPACE_INSTALL_ROOT}/var/artifacts`, "nous-reads.jsonl"));
  const kept = classifierOf(readKept);
  // A card waits at most 20 s for its reading: a code may live only two minutes. Unread counts as expiring, so it shows at once.
  const expiringCode = async (card: { title: string; body: string | null }) => {
    const found = await Promise.race([kept({ question: EXPIRING_CODE_QUESTION, kinds: ["EXPIRING_CODE", "OTHER"], text: `${card.title}\n${card.body ?? ""}` }).catch(() => null), delay(20_000, null, { ref: false })]);
    return found?.kind !== "OTHER";
  };
  return { read, readKept, classify: classifierOf(read), kept, spaceAppPlan: (text: string) => readsAs("SPACEAPP", SPACEAPP_PLAN_QUESTION, text, kept), expiringCode };
}
