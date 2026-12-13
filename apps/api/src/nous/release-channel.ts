import type { NousDecision, Pane } from "@space/contracts";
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

const versionPattern = (version: string) => new RegExp(`(?<![\\w.])${version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.+-])`);
/** The operator's own answer to a Nous decision is a human request when it says yes, names npm, the product and this exact version, and negates nothing. */
export function operatorNpmAnswer(answer: string, train: Train, title = ""): boolean {
  const text = fold(answer).trim(), named = (t: string) => t.includes(train.product) && versionPattern(train.version ?? "").test(t);
  return !!train.version && /^(?:yes|ok(?:ay)?|approved?|ναι|ζητω|ζηταω|θελω|εγκρινω)(?!\p{L})/u.test(text) && !/[?;]\s*$/.test(text) && !/[«»“”]/u.test(text)
    && !/(?<!\p{L})(?:no|not|never|without|don['’]t|οχι|μη|μην|δεν|χωρις)(?!\p{L})/u.test(text)
    && /(?<!\p{L})npm(?!\p{L})/u.test(text)
    // «Ναι, στο npm» answers a question whose title names the product and version; an answer naming any version must name this one.
    && (named(text) || !/\d+\.\d+/.test(text) && named(fold(title)));
}

export const npmRequestAnswer = (messageId: string, train: Train) => `Approved by operator npm request ${messageId} (${train.product} ${train.version})`;
export function explicitNpmApproval(decisions: readonly NousDecision[], train: Train): boolean {
  return decisions.some((decision) => decision.status === "APPROVED" && decision.action?.type === "RELEASE_APPROVE" && decision.action.product === train.product
    && Date.parse(decision.answeredAt ?? decision.createdAt) >= FAST_CHANNEL_ORDER_AT
    && (decision.answer?.startsWith("Approved by operator npm request nous_msg:") && decision.answer.endsWith(`(${train.product} ${train.version})`)
      || !decision.answer?.startsWith("Approved by") && operatorNpmRequest({ id: decision.id, person: true, content: decision.title ?? "" }, train))
    || ["ANSWERED", "APPROVED"].includes(decision.status) && Date.parse(decision.answeredAt ?? "") >= FAST_CHANNEL_ORDER_AT && operatorNpmAnswer(decision.answer ?? "", train, decision.title ?? ""));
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
    if (targets && !operatorNpmRequest(current, train) && !explicitNpmApproval(await deps.decisions?.(ctx.owner) ?? [], train)) return releaseChannelIssue(train);
  }
  return null;
}
