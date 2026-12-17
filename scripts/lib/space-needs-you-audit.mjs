// Measurements over the Needs you audit log (apps/api/src/notifications/needs-you-log.ts); plan clipboard:wPbwNNNHg2q7 stage 1.
// Pure functions over parsed lines {at, event, record}; they return counts only, never card text.
const CARD_EVENT = /^CARD_/;
const HOURS_24 = 24 * 3600e3;
const text = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const payloadOf = (card) => card.last.payload ?? {};
const questionOf = (card) => (payloadOf(card).ask?.question || card.last.title || "").trim();
const titleOf = (card) => card.last.title || "";
const inQuestionOrTitle = (card, re) => re.test(questionOf(card)) || re.test(titleOf(card));

/** One card per record id, from its CARD_* events: last record, answer, first time and whether it reached the operator. */
export function groupCards(lines) {
  const cards = new Map();
  for (const { at, event, record } of lines) {
    if (!CARD_EVENT.test(event ?? "") || !record?.id) continue;
    const card = cards.get(record.id) ?? { id: record.id, first: at, events: 0, reached: false, titles: new Set() };
    cards.set(record.id, card);
    const payload = record.payload ?? {};
    card.events++;
    card.last = record;
    if (payload.answer) card.answer = payload.answer;
    if ((!payload.heldForNous && ["OPEN", "READ", "ACKED"].includes(record.status)) || payload.releasedFromNous) card.reached = true;
  }
  return [...cards.values()];
}
export const reachedOperator = (cards) => cards.filter((card) => card.reached);
export const cardGroup = (card) => `${card.last.source}/${card.last.kind}`;

// Stage 10: since 12/12 a card states its subject and why in payload.brief (contracts needsYouBriefSchema); a subject taken from the body (SUBJECT_FROM_BODY) is not stated.
const briefOf = (card) => payloadOf(card).brief ?? {};
export function statedSubject(card) {
  const payload = payloadOf(card);
  if (text(briefOf(card).subject) && !briefOf(card).gaps?.includes("SUBJECT_FROM_BODY")) return true;
  return (Array.isArray(payload.items) ? payload.items : [payload.ask]).some((item) => text(item?.about));
}
export const statedWhatOrWhy = (card) => Boolean(payloadOf(card).what || payloadOf(card).why || text(briefOf(card).why));
// The gaps that refuse or hold a card (contracts NEEDS_YOU_BLOCKING_GAPS); target 0 among the cards that reached the operator.
export const BLOCKING_GAPS = ["SUBJECT", "SUBJECT_IS_QUESTION", "WHY"];
export const incompleteBrief = (card) => Boolean(payloadOf(card).brief) && BLOCKING_GAPS.some((gap) => briefOf(card).gaps?.includes(gap));
export const shortQuestion = (card) => questionOf(card).split(/\s+/).length <= 6;
export const startNowQuestion = (card) => inQuestionOrTitle(card, /^start now\?$/i);
// The four constant phrases of browserHandoffQuestion (apps/api/src/notifications/browser-handoff.ts) with a site.
export const BROWSER_PHRASES = {
  signIn: /^sign in to \S+( \(.*\))?$/i,
  signInCode: /^enter the sign-in code on \S+( \(.*\))?$/i,
  solveCheck: /^solve the check on \S+$/i,
  takeOver: /^take over the browser on \S+$/i,
};
export const browserPhrase = (card) => Object.entries(BROWSER_PHRASES).find(([, re]) => inQuestionOrTitle(card, re))?.[0] ?? null;
export const needsYouTitle = (card) => inQuestionOrTitle(card, /needs you( \(.*\))?$/i);
export const longTitle = (card) => titleOf(card).length >= 198;
// Greek words in the title next to the English words of the card's fixed phrases. "Checked first:" is not one (stage 8): it is the body's marker, which the face folds under a heading in the interface language.
export const mixedLanguage = (card) => /[ά-ώ]{4,}/i.test(titleOf(card)) && /\b(it still waits|what should happen|needs you)\b/i.test(titleOf(card) + card.last.body);
export const FOREIGN_SCRIPT = /[֐-׿؀-ۿЀ-ӿ一-鿿぀-ヿ가-힯]/;
export const foreignTranslation = (card) => Boolean(payloadOf(card).translated) && FOREIGN_SCRIPT.test(JSON.stringify(payloadOf(card).translated));
export const closedWithoutAnswer = (card) => !card.answer && card.last.status === "RESOLVED";
// The reason is the literal word the resolver falls back to when nobody wrote one.
export const closedWithReason = (card) => closedWithoutAnswer(card) && Boolean(text(payloadOf(card).resolvedReason)) && payloadOf(card).resolvedReason.trim().toLowerCase() !== "resolved";

/** Subjects (link.target, else dedupeKey, else the card) raised more than once, over all cards; and how many later raises carry payload.history (stage 7). */
export function repeatedSubjects(cards) {
  const groups = new Map();
  for (const card of cards) {
    const key = card.last.link?.target || card.last.dedupeKey || card.id;
    groups.set(key, [...(groups.get(key) ?? []), card]);
  }
  const repeated = [...groups.values()].filter((list) => list.length > 1);
  const later = repeated.flatMap((list) => [...list].sort((a, b) => a.first.localeCompare(b.first)).slice(1));
  return { subjects: groups.size, repeated: repeated.length, cardsInRepeated: repeated.reduce((a, list) => a + list.length, 0), most: Math.max(0, ...repeated.map((list) => list.length)),
    laterRaises: later.length, laterWithHistory: later.filter((card) => payloadOf(card).history?.length > 0).length };
}

export const PROBLEM_ANSWER = /δεν (εμφαν|μου εμφαν|ναοιγ|ανοιγ|ανοίγ|ξερω|ξέρω|εχω|έχω καμ)|λευκ|ξανα|ξανά|problem|NOT_FOUND|κλεισει|κλείσει|γιατι|γιατί/i;
/** Problem answers, and those with no later card on the same pane or target that reached the operator within 24 h. */
export function problemAnswers(cards) {
  const problems = cards.filter((card) => card.answer && PROBLEM_ANSWER.test(card.answer.text ?? ""));
  const unanswered = problems.filter((card) => !cards.some((other) => other.id !== card.id && other.reached && other.first > card.answer.at
    && (other.last.paneId === card.last.paneId || (other.last.link?.target && other.last.link.target === card.last.link?.target))
    && Date.parse(other.first) - Date.parse(card.answer.at) < HOURS_24));
  return { answers: cards.filter((card) => card.answer).length, problems: problems.length, noNewCard: unanswered.length };
}

export function eventsPerCard(cards) {
  const counts = cards.map((card) => card.events).sort((a, b) => a - b);
  return { median: counts[counts.length >> 1] ?? 0, max: counts.at(-1) ?? 0 };
}

const COUNTED = { statedSubject, statedWhatOrWhy, incompleteBrief, shortQuestion, startNowQuestion, browserPhrase, needsYouTitle, longTitle, mixedLanguage, foreignTranslation, closedWithoutAnswer, closedWithReason };
/** The numbers of every measurement: totals, and per source/kind over the cards that reached the operator. */
export function auditReport(lines) {
  const cards = groupCards(lines);
  const reached = reachedOperator(cards);
  const count = (list) => Object.fromEntries(Object.entries(COUNTED).map(([name, fn]) => [name, list.filter((card) => fn(card)).length]));
  const phrases = Object.fromEntries(Object.keys(BROWSER_PHRASES).map((name) => [name, reached.filter((card) => browserPhrase(card) === name).length]));
  const bySource = {};
  for (const card of reached) (bySource[cardGroup(card)] ??= []).push(card);
  return {
    cards: cards.length,
    reached: reached.length,
    reachedMeasures: count(reached),
    browserPhrases: phrases,
    foreignTranslationAllCards: cards.filter(foreignTranslation).length,
    repeatedSubjects: repeatedSubjects(cards),
    problemAnswers: problemAnswers(cards),
    eventsPerCard: eventsPerCard(cards),
    bySource: Object.fromEntries(Object.entries(bySource).sort().map(([key, list]) => [key, { reached: list.length, ...count(list) }])),
  };
}
