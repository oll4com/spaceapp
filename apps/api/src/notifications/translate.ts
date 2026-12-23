import { readFile } from "node:fs/promises";
import { NEEDS_YOU_CHECKED_HEADER, NEEDS_YOU_FIXED_WORDS, needsYouAsk, needsYouCardTexts, needsYouHistory, type NeedsYouMailTranslation, type NeedsYouTranslation, type SpaceNotification, type UiLanguage } from "@space/contracts";
import { gatewayRequestIdHeader } from "../gateway-request-id.js";
import { codexServiceRoot } from "../room-agent-model-resolver.js";
import { createGatewayFallback, FREE_POOLS, GRANTED_POOLS } from "../gateway-fallback.js";

/**
 * Translates strings into the operator's language, same order; null when no translator is set up; throws (no card text) when the answer is unusable.
 * `traceId` (the card's id) goes to Space Gateway as x-request-id, so its request log rows name the card (OBS-006).
 */
export type CardTranslate = (texts: string[], language: UiLanguage, traceId?: string) => Promise<string[] | null>;

/** A batch translated except some texts (null in `texts`, same order): a card is thrown away whole, the step log keeps the rest. */
export class PartialTranslation extends Error {
  constructor(message: string, readonly texts: (string | null)[]) { super(message); }
}

const NAMES: Record<UiLanguage, string> = { en: "English", el: "Greek" };
/** Technical bound: the translations kept in memory (about 2 MB); a text dropped from them is only asked again. */
const CACHED = 5_000;

// Free pools before Codex: stable 29-30/11, all 139 failed card translations were Gemini, groq and Codex out of room.
// Stable 4-5/12: 159 more failed with every route spent, while Cloudflare's gpt-oss-120b (730/758) and Adaption's gemma-4-31b-it (1681/1773) answered over 7 days.
// Cloudflare stops at 256 tokens unless told, and gpt-oss spends them reasoning: 5/12 every card longer than a line came back content null.
// Inception left (7/12: 402 "Free tier limit reached"; its Mercury API closes 28/12).
const MORE_FREE_POOLS = [{ path: "/pools/cloudflare/v1", model: "@cf/openai/gpt-oss-120b", body: { max_tokens: 4000 } }, { path: "/pools/adaption/v1", model: "gemma-4-31b-it" }];
// Groq caps gpt-oss at 3072 tokens and it spent them reasoning (stable 7d to 6/12: 213/802 answers cut, half a JSON object); a translation needs little thought.
const TRANSLATOR_POOLS = FREE_POOLS.map((route) => route.path === "/pools/groq/v1" ? { ...route, body: { reasoning_effort: "low" } } : route);
/**
 * Operator 1/11 23:09 BKK «needs you να ειναι στην γλώσσα που εχω ορισει … και επεξηγηματικα»: agents, copilots and Space write cards in English,
 * so a card's text is translated once when it is raised through Space Gateway (the API's own key): the free pools first, then the cheapest Codex
 * model, so translations leave the Codex week to the operator's panes (plan clipboard:nsWKwUFhUFWA slice 7). A text translated before (the same
 * title, an Approve/Decline pair, a step) comes from a least-recently-used memory and is not asked again.
 */
/** The JSON object in a model's answer, fenced or with words around it; null when there is none. */
function objectIn(content: unknown): Record<string, unknown> | null {
  const text = typeof content === "string" ? content.replace(/^```(?:json)?\s*|\s*```$/g, "") : "";
  for (const candidate of [text, text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)]) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { /* the next candidate */ }
  }
  return null;
}

/**
 * Throws with each route's refusal, so the log says why a card kept its producer's words (22/12: 429s read as bad JSON).
 * Operator 20/12 (Codex 0/4 active, OpenCode missing for the API: 29 cards left unwritten): the card writer's route when the Room Agent's model does
 * not answer, the translator's own (free pools, then the cheapest Codex model); the Room Agent's decisions keep only its selected model (rule 4/12).
 */
export function createCardCompleter(options: { baseUrl: string | null; keyFile: string | null; model?: string; fetchImpl?: typeof fetch;
  first?: (systemPrompt: string, content: string, traceId?: string) => Promise<string | null> }) {
  const askGateway = createGatewayFallback(options.fetchImpl);
  return async (systemPrompt: string, content: string, traceId?: string, accept: (answer: string) => boolean = (answer) => objectIn(answer) !== null): Promise<string | null> => {
    const first = options.first ? await options.first(systemPrompt, content, traceId).catch(() => null) : null;
    if (first && accept(first)) return first;
    const key = options.keyFile ? (await readFile(options.keyFile, "utf8").catch(() => "")).trim() : "";
    if (!options.baseUrl || !key) return null;
    const headers = { authorization: `Bearer ${key}`, "content-type": "application/json", ...gatewayRequestIdHeader(traceId) };
    const answer = await askGateway({ root: codexServiceRoot(options.baseUrl), headers, timeoutMs: 30_000, accept: (text) => typeof text === "string" && accept(text),
      pools: [...GRANTED_POOLS, ...TRANSLATOR_POOLS, ...MORE_FREE_POOLS, { path: "/v1", model: options.model ?? "gpt-5.6-luna", timeoutMs: 90_000 }],
      body: { messages: [{ role: "system", content: systemPrompt }, { role: "user", content }] } });
    return typeof answer.content === "string" ? answer.content : null;
  };
}

export function createCardTranslator(options: { baseUrl: string | null; keyFile: string | null; model?: string; fetchImpl?: typeof fetch }): CardTranslate {
  const askGateway = createGatewayFallback(options.fetchImpl);
  const cache = new Map<string, string>();
  const cacheKey = (language: UiLanguage, text: string) => `${language}\n${text}`;
  return async (texts, language, traceId) => {
    const key = options.keyFile ? (await readFile(options.keyFile, "utf8").catch(() => "")).trim() : "";
    if (!options.baseUrl || !key) return null;
    // Keyed, empty strings left out: given an array, the model dropped the empty "Checked first" string about 1 call in 10 (1/11), and the whole card stayed English.
    // The keys run without gaps (12/11 public-host reboot card: given 0,1,3,4,5 the model renumbered them, the question read «Έγκριση» and both buttons «Απόρριψη»).
    const ask = async (asked: Record<string, string>): Promise<Record<string, unknown>> => {
      const root = codexServiceRoot(options.baseUrl!);
      const headers = { authorization: `Bearer ${key}`, "content-type": "application/json", ...gatewayRequestIdHeader(traceId) };
      const system = `Translate each value of the user's JSON object into ${NAMES[language]} for the operator of SpaceApp, addressing them informally. `
        + "Keep ids (pane:…, qm:207, mailrev:…, clipboard:…), URLs, e-mail addresses, file paths, commands, code, numbers, hashes, product and people's names, "
        + "and a mail's subject or a list's name in quotes exactly as they are. Translate labels such as \"Template:\" or \"Sender:\". "
        + "Translate every part of a value, the fixed phrase around a name or a quoted subject too (\"Sign in to …\", \"What should happen with the mail from …\"). "
        + "Keep line breaks, bullets and numbering. Answer with only a JSON object with the same keys.";
      // Codex last gets 90 s (stable 7 days to 14/12: 85 of 782 luna answers took 30-64 s, so 30 s cut the last route and a free pool's non-JSON answer threw the card away).
      // Stage 8: a flawed answer asks the next route like an unusable one; when every route's is, the card shows its original (the first one comes back, so it is checked again).
      const flawOf = (answer: Record<string, unknown> | null) => answer && Object.entries(asked).map(([key, text]) => language === "el" && typeof answer[key] === "string" ? translationFlaw(text, answer[key]) : null).find(Boolean);
      const { content } = await askGateway({ root, headers, pools: [...GRANTED_POOLS, ...TRANSLATOR_POOLS, ...MORE_FREE_POOLS, { path: "/v1", model: options.model ?? "gpt-5.6-luna", timeoutMs: 90_000 }], timeoutMs: 30_000,
        body: { messages: [{ role: "system", content: system }, { role: "user", content: JSON.stringify(asked) }] }, accept: (answer) => { const parsed = objectIn(answer); return parsed !== null && !flawOf(parsed); } });
      const parsed = objectIn(content);
      if (!parsed) throw new Error(`The card translator's answer was not a JSON object (${typeof content === "string" ? content.length : 0} characters).`);
      // Every route refused it (stable 13/12 01:17-02:01Z: one step with foreign letters threw its 39 batch-mates away each retry): only the flawed values go, never asked again.
      for (const key of Object.keys(asked)) {
        const flaw = language === "el" && typeof parsed[key] === "string" ? translationFlaw(asked[key]!, parsed[key]) : null;
        if (flaw) { refused.set(key, flaw); delete parsed[key]; }
      }
      return parsed;
    };
    const refused = new Map<string, string>();
    const known = (text: string) => {
      const hit = cache.get(cacheKey(language, text));
      if (hit !== undefined) { cache.delete(cacheKey(language, text)); cache.set(cacheKey(language, text), hit); }
      return hit;
    };
    const places = texts.flatMap((text, index) => text.trim() && known(text) === undefined ? [index] : []);
    if (!places.length) return texts.map((text) => text.trim() ? cache.get(cacheKey(language, text))! : text);
    const asked = Object.fromEntries(places.map((place, key) => [String(key), texts[place]!]));
    const answer = await ask(asked);
    // A number or yes/no kept as written is its text; a key the model left out is asked once more alone, so one value never throws the card away.
    // Into Greek, a value still in English prose is left out too, never cached (stable 23/11, card 0cbcf2e5: body and checks came back English).
    const value = (key: string) => typeof answer[key] === "string" ? (language === "el" && readsEnglish(answer[key]) ? null : answer[key])
      : typeof answer[key] === "number" || typeof answer[key] === "boolean" ? String(answer[key]) : null;
    const missing = Object.keys(asked).filter((key) => value(key) === null && !refused.has(key));
    if (missing.length) Object.assign(answer, await ask(Object.fromEntries(missing.map((key) => [key, asked[key]!]))));
    const still = Object.keys(asked).filter((key) => value(key) === null);
    for (const [index, place] of places.entries()) if (value(String(index)) !== null) cache.set(cacheKey(language, texts[place]!), value(String(index))!);
    while (cache.size > CACHED) cache.delete(cache.keys().next().value!);
    const out = texts.map((text, index) => !text.trim() ? text : places.includes(index) ? value(String(places.indexOf(index))) : cache.get(cacheKey(language, text))!);
    if (still.length) throw new PartialTranslation(refused.size ? `The card translator's answer was refused: ${[...new Set(refused.values())].join(", ")} (texts ${still.join(", ")} of ${Object.keys(asked).length}).`
      : `The card translator left out texts ${still.join(", ")} of ${Object.keys(asked).length}, twice.`, out);
    return out as string[];
  };
}

/**
 * The translator's version, kept on each translation. 2 (1/11): texts keyed by place, labels translated, subjects and list names kept; stable's
 * 19:47 UTC translation of campaign card ab76acad (version 1) left its labels English and read 40 % Greek. 3 (12/11): keys without gaps, so the cards
 * a renumbered answer shifted are made again. 4 (12/12, plan clipboard:wPbwNNNHg2q7 stage 3): the brief's subject and why too, so the face never
 * mixes languages; a version 3 one still shows until it is made again. 5 (12/12, stage 8): a Greek value with foreign letters or far shorter than its
 * source is refused, and the prompt says to translate Space's fixed phrases too. 6 (12/12, NEEDSYOU-001): earlier cards' close reasons too (`reasons`).
 * 7 (13/12): marked Latin letters and brackets the source lacks are refused too, so the translations made before are checked again.
 * 8 (22/12): Space's own options from their table, texts already Greek kept as written, and a word mixing alphabets refused.
 * 9 (22/12): the plan card's Why and Where labels too.
 * Raise it when the prompt or protocol changes.
 */
export const CARD_TRANSLATOR_VERSION = 9;

const ENGLISH_WORDS = new Set("the and to of a an in is are be you your for on with this that it we our i my me as at by from have has will can not or please if do".split(" "));
/**
 * Whether a text reads in a language other than English or Greek (operator 21/11 nous_msg:e9b4df3e: a French mail on a card stayed French): mostly
 * another script (Cyrillic, CJK, Thai…), or Latin words of which under 1 in 10 is a common English word (English prose runs about 1 in 3).
 * shortcut: a word list, not a language detector; upgrade to the model's own verdict if real cards are misjudged.
 */
export function foreignLanguage(text: string): boolean {
  const plain = text.replace(/https?:\/\/\S+|\S+@\S+|\b[a-z_]+:[\w-]{4,}/gi, " ");
  const letters = plain.match(/\p{L}/gu)?.length ?? 0;
  const latin = plain.match(/\p{Script=Latin}/gu)?.length ?? 0;
  const greek = plain.match(/\p{Script=Greek}/gu)?.length ?? 0;
  if (letters - latin - greek > letters * 0.3) return true;
  if (latin <= greek) return false;
  const words = plain.toLowerCase().match(/\p{Script=Latin}+/gu) ?? [];
  return words.length >= 3 && words.filter((word) => ENGLISH_WORDS.has(word)).length < words.length * 0.1;
}

/**
 * Whether a text still reads as English prose: more Latin than Greek letters and 3+ common English words, at least 1 in 5 of its Latin words
 * (English prose runs about 1 in 3). Quoted text (a subject, a list's name) is kept as written, so it counts for nothing.
 * shortcut: a word list, not a language detector; upgrade to the model's own verdict if real cards are misjudged.
 */
export function readsEnglish(text: string): boolean {
  const plain = text.replace(/https?:\/\/\S+|\S+@\S+|\b[a-z_]+:[\w-]{4,}|"[^"\n]*"|“[^”\n]*”|«[^»\n]*»|`[^`\n]*`/gi, " ");
  if ((plain.match(/\p{Script=Latin}/gu)?.length ?? 0) <= (plain.match(/\p{Script=Greek}/gu)?.length ?? 0)) return false;
  const words = plain.toLowerCase().match(/\p{Script=Latin}+/gu) ?? [];
  const common = words.filter((word) => ENGLISH_WORDS.has(word)).length;
  return common >= 3 && common >= words.length * 0.2;
}

/** Technical: a Greek value shorter than this share of a source of at least `TRANSLATION_SHORT_SOURCE` characters dropped most of it (Greek runs about as long as English). */
const TRANSLATION_MIN_SHARE = 0.3;
const TRANSLATION_SHORT_SOURCE = 80;
const strayLetters = (text: string) => text.match(/(?![\p{Script=Greek}\p{Script=Latin}])\p{L}/gu)?.length ?? 0;
/** Latin letters beyond A-Z (đ, ủ, é): a translation adds none its source lacks (stable 13/12, campaign card faa5ddc7: «66 đủνιοι παραλήπτες»). */
const markedLatin = (text: string) => new Set(text.normalize("NFC").match(/(?![A-Za-z])\p{Script=Latin}/gu) ?? []);
/** Words mixing Greek and Latin letters (22/12: «ναC», «Αγνόρέήστο» beside it). */
export const mixedWords = (text: string) => new Set((text.match(/\p{L}+/gu) ?? []).filter((word) => /\p{Script=Greek}/u.test(word) && /\p{Script=Latin}/u.test(word)));
/** Stable 13/12, the same card: «Διάβασε και([-έγκρινε])», the model's edit marks left in the value. */
const brackets = (text: string) => text.match(/[[\]{}<>]/g)?.length ?? 0;
/**
 * Why a Greek value cannot stand for its source, else null (stage 8; audit: 2 translations had letters of another alphabet inside a Greek word): letters that are
 * neither Greek nor Latin beyond the source's own, added Latin words that read as a third language (`foreignLanguage`), or most of the source gone.
 */
export function translationFlaw(source: string, value: string): string | null {
  if (strayLetters(value) > strayLetters(source)) return "letters of a foreign alphabet";
  const own = markedLatin(source);
  if ([...markedLatin(value)].some((letter) => !own.has(letter))) return "letters of a foreign alphabet";
  if (brackets(value) > brackets(source)) return "brackets its source does not have";
  const mixed = mixedWords(source);
  if ([...mixedWords(value)].some((word) => !mixed.has(word))) return "a word of two alphabets";
  // The names a translation keeps are its source's own words ("Συνδέσου στο Google Cloud Console"): only the Latin words it added can be a third language.
  const kept = new Set(source.toLowerCase().match(/\p{Script=Latin}+/gu) ?? []);
  if (foreignLanguage(value.replace(/\p{Script=Latin}+/gu, (word) => kept.has(word.toLowerCase()) ? " " : word))) return "a third language";
  return source.length >= TRANSLATION_SHORT_SOURCE && value.trim().length < source.length * TRANSLATION_MIN_SHARE ? "far shorter than its source" : null;
}

/** Greek already on every line: the card writer's words, a Greek agent's. Translating them again only changes them (22/12, card 95332443). */
const readsGreek = (text: string) => /\p{Script=Greek}/u.test(text) && text.split("\n").every((line) => !/[A-Za-z]{3,}/.test(line) || (/\p{Script=Greek}/u.test(line) && !readsEnglish(line)));
/** Into Greek, a card with any Latin word (Nous writes Greek already); into English, one with a text in a third language. */
const needsTranslation = (texts: string[], language: UiLanguage) => language === "en" ? texts.some(foreignLanguage) : texts.some((text) => /[A-Za-z]{3,}/.test(text));

/**
 * The mail a card names, translated when it reads in neither Greek nor English (the original kept beside it); null when no translator is set up.
 * Throws when the model fails, so the card stays as it is and its mail shows in its own language.
 */
export async function translateMail(translate: CardTranslate, mail: NeedsYouMailTranslation["original"], language: UiLanguage, traceId?: string): Promise<NeedsYouMailTranslation | null> {
  if (!foreignLanguage(`${mail.subject}\n${mail.text}`)) return { language, original: mail };
  const out = await translate([mail.subject, mail.text], language, traceId);
  return out ? { language, original: mail, subject: out[0]!, text: out[1]! } : null;
}

/** The labels Space's plan card writes in its body (plan-needs-you.ts): fixed words, so a Greek body is not sent to the model for them. */
const BODY_LABELS: Partial<Record<UiLanguage, Record<string, string>>> = { el: { "Why: ": "Γιατί: ", "Where: ": "Πού: " } };
const withLabels = (text: string, language: UiLanguage) => text.split("\n").map((line) => {
  const label = Object.entries(BODY_LABELS[language] ?? {}).find(([from]) => line.startsWith(from));
  return label ? label[1] + line.slice(label[0].length) : line;
}).join("\n");

/** A card's translation into `language`, null when it needs none or the model failed. */
export async function translateCard(translate: CardTranslate, record: Pick<SpaceNotification, "title" | "body" | "payload"> & { id?: string }, language: UiLanguage): Promise<NeedsYouTranslation | null> {
  const { texts, from } = needsYouCardTexts(record);
  // NEEDSYOU-001: earlier cards' close reasons are their closers' English sentences; translated last, outside `from`, so the card's texts keep their places.
  const closes = needsYouHistory(record).flatMap((entry) => entry.reason ? [[entry.id, entry.reason] as const] : []);
  if (!needsTranslation([...texts, ...closes.map(([, reason]) => reason)], language)) return null;
  const wanted = [...texts, ...closes.map(([, reason]) => reason)].map((text, index) => index === 1 ? withLabels(text, language) : text);
  const settled = wanted.map((text) => NEEDS_YOU_FIXED_WORDS[language]?.[text] ?? (!text.trim() || (language === "el" && readsGreek(text)) ? text : null));
  const rest = wanted.filter((_, index) => settled[index] === null);
  const translated = rest.length ? await translate(rest, language, record.id) : [];
  if (!translated) return null;
  const all = settled.map((text) => text ?? translated.shift()!);
  const out = all.slice(0, texts.length);
  const reasons = Object.fromEntries(closes.map(([id], index) => [id, all[texts.length + index]!]));
  const [title, main, checked, question, ...after] = out as [string, string, string, string, ...string[]];
  const [subject, why] = after.splice(-2) as [string, string];
  // Stage 6: what is left after the options is one effect per option (needsYouCardTexts).
  const effects = after.splice(needsYouAsk(record).options?.length ?? 0);
  return { language, from, title, body: checked.trim() ? `${main}${NEEDS_YOU_CHECKED_HEADER}${checked}` : main, question,
    options: after, ...(effects.length ? { effects } : {}), subject, why, ...(closes.length ? { reasons } : {}), version: CARD_TRANSLATOR_VERSION };
}
