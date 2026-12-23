/**
 * Dry run of the From resolver over the recorded history (operator 3/12, nous_msg:b8dd0b77): read-only, sends nothing.
 * `npm run sender:dry-run -w @space/api -- [recipient ...]`; no recipient: every catalog counterpart, compared with the catalog's own pick.
 * The catalog's registry and sign-in rows (3/12 snapshot) stand in for the live registry and sign-ins the API reads fresh.
 * shortcut: no classifier here, so a REG_MAIL row counts as INBOUND (registrationKind); pass the API's classify if a run must weigh registrations.
 */
import { readFile } from "node:fs/promises";
import { NOUS_SENDER_IDENTITIES_FILE } from "../nous/mail-tools.js";
import { CATALOG_KIND, catalogEvidence, counterparts, resolveSender, type SenderCatalog } from "./sender-resolution.js";

const catalog = JSON.parse(await readFile(process.env.SENDER_IDENTITIES_FILE ?? NOUS_SENDER_IDENTITIES_FILE, "utf8")) as SenderCatalog & {
  counterparts: Array<{ id: string; domains?: string[]; counterpartAddresses?: string[]; identityAddress?: string | null }> };
const kinds = { ...CATALOG_KIND, REGISTRY: "APPLICATION", SIGNIN: "REGISTRATION" } as const;
const recipients = process.argv.slice(2);
if (recipients.length) {
  for (const to of recipients) console.log(`${to}\t${JSON.stringify(resolveSender(await catalogEvidence(catalog, counterparts([to]), kinds)))}`);
} else {
  const tally: Record<string, number> = {};
  for (const entry of catalog.counterparts) {
    const targets = [...(entry.domains ?? []), ...(entry.counterpartAddresses ?? []).filter((address) => counterparts([address])[0]?.includes("@"))];
    const { from, reason } = resolveSender(await catalogEvidence({ counterparts: [entry] }, targets.map((target) => target.toLowerCase()), kinds));
    const verdict = !from ? "NO_PICK" : from === entry.identityAddress ? "SAME" : entry.identityAddress ? "DIFFERENT" : "NEW";
    tally[verdict] = (tally[verdict] ?? 0) + 1;
    if (verdict === "DIFFERENT" || verdict === "NEW") console.log(`${verdict}\t${entry.id}\tresolver=${from}\tcatalog=${entry.identityAddress ?? "-"}\t${reason}`);
  }
  console.log(JSON.stringify(tally));
}
