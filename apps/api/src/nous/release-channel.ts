import type { NousDecision, Pane } from "@space/contracts";
import type { NousRepository } from "@space/db";
import { CARD_ANSWER } from "../space-lines.js";
import type { TextClassify } from "../text-classifier.js";
import type { NousAwayTurn } from "./away.js";
import type { NousToolContext, NousToolDeps } from "./tool-deps.js";

type Train = { product: string; version?: string; captain?: { paneId: string; name: string } };
const FAST_CHANNEL_ORDER_AT = Date.parse("2026-11-29T05:31:00.000Z");
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const PUBLIC = /\bnpm\s+(?:publish|dist-tag)\b|\bgh\s+release\s+create\b|\b(?:publish-prepared|publish)\b|\bgit\s+(?:push|tag)\b|\bghcr\b[^;\n]*\bpush\b|\brelease-train\s+(?:publishing|published)\b|\brelease\s+(?:it|now|run-spaceapp)\b|(?<!\p{L})δημοσιευ\p{L}*/u;
const NEGATED = /\b(?:no|never|not|without|don['’]t|do not)\s+(?:(?:run|use|do)\s+)?(?:npm(?:\s+(?:publish|dist-tag))?|(?:a |the )?github release|ghcr(?:\s+push)?|publish\w*|git\s+(?:push|tag))\b|(?:χωρις|οχι|μην?)\s+(?:npm|δημοσιευ\p{L}*)/gu;
const publicText = (text: string) => fold(text).replace(NEGATED, "");
const publishes = (text: string) => PUBLIC.test(publicText(text))
  && (!/\bfast(?:[ -](?:channel|bundle))?\b/.test(publicText(text)) || /\bnpm\b|\bgithub\b|\bghcr\b|\bgh\s+release\b/.test(publicText(text)));

/** nous_msg:a4e9fe67: box patches use fast bundles; a green lab never chooses the npm channel. */
export const fastChannelOnly = (train: Train) => train.product === "run-spaceapp" && /^v?\d+\.\d+\.[1-9]\d*(?:[-+].*)?$/.test(train.version ?? "");
export const releaseChannelIssue = (train: Train) => `${train.product} ${train.version} is a patch: use the signed fast bundle, not the public npm/GitHub/GHCR release. `
  + "The operator's channel order (nous_msg:a4e9fe67) wins over mayPublish, a green lab and an earlier candidate approval. "
  + "Public npm releases are for a new minor/major, or an explicit human request naming npm and this version. Nothing asked or sent.";

export function operatorNpmRequest(message: NousAwayTurn["operatorMessage"], train: Train): boolean {
  if (!message?.person || !train.version) return false;
  const text = publicText(message.content);
  // A question, quote or negated request supplies no publication order.
  const version = train.version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return !/[?;]\s*$/.test(text) && !/[«»“”]/u.test(text) && text.includes(train.product) && new RegExp(`(?<![\\w.])${version}(?![\\w.+-])`).test(text)
    && /\bnpm\b/.test(text) && /(?:^|[.!\n]\s*|\bplease\s+)(?:publish\b|release\b|(?:run\s+)?npm\s+publish\b|δημοσιευ\p{L}*|βγαλε(?=\s))/u.test(text.trim());
}

const CARD_HEAD = new RegExp(`^(?:\\[.*?\\] )?${CARD_ANSWER} to "`);
const NPM_CARD = "The text is a JSON object: message is what the operator of SpaceApp sent, product and version name one release (run-spaceapp is SpaceApp's own public package). "
  + "A message that starts with an optional [label] and 'My answer to \"<card>\": <pick>' answers a card: the operator read the card's text and picked an answer; 'Do it yourself' means an agent does what the card says, which accepts it. "
  + "First look at the card's text alone: does it state a yes to npm (yes, approved, go) or does it ask (a question, in Greek ending in ';')? A card that asks is never YES, whatever the pick: it is OTHER, or NO when the pick refuses. "
  + "YES: the card's text itself states a yes to publishing exactly this version of this product on npm, and the pick accepts the card; what must happen first, an open date or other approvals in the same card lower no confidence. "
  + "A card that names no product but this version, or says SpaceApp, means this product. "
  + "NO: the operator refuses, forbids, withdraws or puts off publishing this version on npm, by the pick, by accepting a card that says no to npm, or in their own words. "
  + "OTHER: anything else: an accepted card that asks, a card or message that only mentions npm or reports on the release, a sign-in or code for it, another product or version, a remark or a question. "
  + "When neither a yes nor a no to publishing is stated, OTHER is certain.";
const PAGE = 200;

/** nous_msg:674813f3 (23/12): the operator's answer to a card that says yes to npm for this version is their npm request until it ships. Returns that message's id;
 *  the yes is kept as its meta.npmRequest. Newest first, so a later no wins; an unread or unsure message holds. A paired phone's answer never counts (P1-1). */
export async function cardNpmRequest(repository: Pick<NousRepository, "listOperatorMessages" | "updateMessage">, classify: TextClassify, owner: string, train: Train): Promise<string | null> {
  const { product, version } = train;
  if (!version) return null;
  for (let before: string | undefined; ;) {
    const page = await repository.listOperatorMessages(owner, { since: new Date(FAST_CHANNEL_ORDER_AT).toISOString(), limit: PAGE, ...(before ? { before } : {}) });
    for (const { id, content, meta } of page) {
      if (meta.person !== true || !fold(content).includes("npm") || !content.split(/[^\w.+-]+/).some((word) => word.replace(/^v|\.+$/g, "") === version)) continue;
      const kept = meta.npmRequest as { product: string; version: string } | undefined;
      if (kept?.product === product && kept.version === version) return id;
      const read = await classify({ question: NPM_CARD, kinds: ["YES", "NO", "OTHER"], text: JSON.stringify({ product, version, message: content }) }).catch(() => null);
      if (!read || read.confidence < 0.8 || read.kind === "NO") return null;
      if (read.kind === "OTHER" || meta.mobile || !CARD_HEAD.test(content)) continue;
      await repository.updateMessage(owner, id, { meta: { ...meta, npmRequest: { messageId: id, product, version } } });
      return id;
    }
    if (page.length < PAGE) return null;
    before = page.at(-1)!.id;
  }
}

export const npmRequestAnswer = (messageId: string, train: Train) => `Approved by operator npm request ${messageId} (${train.product} ${train.version})`;
/** Φ1.3 (6): the npm request an approval carries (refs.npmRequest), or the operator's own tap on a RELEASE card asking npm for this exact version. */
export function explicitNpmApproval(decisions: readonly NousDecision[], train: Train): boolean {
  return decisions.some((decision) => decision.status === "APPROVED" && decision.action?.type === "RELEASE_APPROVE" && decision.action.product === train.product
    && Date.parse(decision.answeredAt ?? decision.createdAt) >= FAST_CHANNEL_ORDER_AT
    && (decision.refs?.npmRequest?.product === train.product && decision.refs?.npmRequest.version === train.version
      || decision.refs?.answeredBy === "OPERATOR" && decision.action.channel === "NPM" && decision.action.version === train.version));
}

export const CAPTAIN_STEPS = new Set(["an npm or GitHub release", "a push or tag"]);
export const releaseYes = async (deps: Pick<NousToolDeps, "decisions">, owner: string, product: string) =>
  (await deps.decisions?.(owner, 200).catch(() => [] as NousDecision[]) ?? [])
    .find((earlier) => earlier.status === "APPROVED" && earlier.action?.type === "RELEASE_APPROVE" && earlier.action.product === product);

/** All pane entry points, including standing dispatch and a whole Control batch, meet the channel rule before any action. */
export async function releaseChannelToolIssue(deps: NousToolDeps, tool: string, args: Record<string, unknown>, ctx: NousToolContext): Promise<string | null> {
  type Send = { text: string; refs: string[]; room?: string };
  const sends: Send[] = [];
  const batch = (actions: unknown, room?: string) => {
    for (const action of (Array.isArray(actions) ? actions : []) as Array<Record<string, unknown>>) {
      const target = action.target as { paneIds?: string[]; paneNames?: string[] } | undefined;
      if (action.kind === "pane" && ["prompt", "continue"].includes(String(action.operation)) && typeof action.text === "string")
        sends.push({ text: action.text, refs: [...target?.paneIds ?? [], ...target?.paneNames ?? []], room });
    }
  };
  const action = tool === "space_ask_operator" ? args.action as NousDecision["action"] : null;
  if (["space_send_to_pane", "space_copilot_brief"].includes(tool)) sends.push({ text: String(args.text), refs: (args.panes ?? [args.pane]) as string[], room: String(args.room) });
  if (tool === "space_execute") batch(args.actions, String(args.room));
  if (action?.type === "PANE_TEXT") sends.push({ text: action.text, refs: [action.paneId], room: action.roomId });
  if (action?.type === "SPACE_CONTROL") batch(action.actions, action.roomId);
  const publishing = sends.filter((send) => publishes(send.text));
  if (!publishing.length && action?.type !== "RELEASE_APPROVE") return null;
  const trains = await deps.liveTrains?.() ?? [];
  const current = ctx.turn?.reason === "OPERATOR" ? ctx.turn.operatorMessage : null;
  for (const train of trains.filter(fastChannelOnly)) {
    let targets = action?.type === "RELEASE_APPROVE" && action.product.split(/\s+/)[0] === train.product;
    for (const send of publishing) {
      if (send.text.includes(train.product)) { targets = true; break; }
      const rooms = await deps.rooms(ctx.owner);
      const room = rooms.find((row) => row.id === send.room || fold(row.name) === fold(send.room ?? ""));
      const panes: Pane[] = room ? await deps.listPanes(room.id) : [];
      if (panes.some((pane) => pane.id === train.captain?.paneId && (!send.refs.length || send.refs.some((ref) => ref === pane.id || `pane:${ref}` === pane.id
        || fold(ref) === fold(pane.paneName ?? pane.title ?? ""))))) targets = true;
    }
    if (targets && !operatorNpmRequest(current, train) && !explicitNpmApproval(await deps.decisions?.(ctx.owner) ?? [], train)
      && !await deps.npmCard?.(ctx.owner, train)) return releaseChannelIssue(train);
  }
  return null;
}
