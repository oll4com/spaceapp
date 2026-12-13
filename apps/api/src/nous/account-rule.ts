import { ACCOUNT_NAMED, namedSites } from "./tool-guards.js";

const ACCOUNT_CONTEXT = /\b(?:accounts?|sign(?:ed|ing)?[- ]?(?:in|up)|log(?:ged|ging)?[- ]?in|registr\w*|enrol\w*|applications?|posts?|posting|repl(?:y|ies))\b|λογαριασμ|συνδ[εέ]|εγγραφ|αιτ[ηή]σ|αναρτ|απαντ/iu;

/** A site's account instruction cannot borrow addresses from unrelated infrastructure or campaign notes. */
export function ruleAccountNames(
  rule: { title: string; body: string },
  sites: string[],
  namesSite: (site: string, text: string) => boolean
): string[] {
  const matchesSite = (text: string) => sites.some((site) => namesSite(site, text));
  const titleScoped = matchesSite(rule.title) && ACCOUNT_CONTEXT.test(rule.title.replace(ACCOUNT_NAMED, ""));
  const clauses = [rule.title, ...rule.body.split(/(?:[.!?;](?=\s|$)|\r?\n)+/u)];
  return [...new Set(clauses.flatMap((clause) => {
    if (!matchesSite(clause)) {
      // An account title scopes a bare address, but never another site's instruction.
      if (!titleScoped || namedSites(undefined, [clause]).length) return [];
    }
    const withoutAccounts = clause.replace(ACCOUNT_NAMED, "");
    const accountList = withoutAccounts.replace(/^\s*[-*]?\s*(?:(?:use|using|with|as|from)\s+)?/iu, "");
    // 12/12: a catalog line "space_owner@spaceapp.example = … Civo …" maps its account to the sites it lists (two Civo briefs naming it were held).
    const scoped = ACCOUNT_CONTEXT.test(withoutAccounts) || (titleScoped && /^[\s,|/<>()[\]*-]*$/u.test(accountList))
      || new RegExp(`^\\s*[-*]?\\s*${ACCOUNT_NAMED.source}\\s*[=:]`, "iu").test(clause);
    return [...clause.matchAll(ACCOUNT_NAMED)]
      .filter((match) => scoped || /\buse\s+$/iu.test(clause.slice(0, match.index)))
      .map((match) => match[0]);
  }))];
}
