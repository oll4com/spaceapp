import type { NousProgram } from "@space/contracts";

const GUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Which of our companies a mail names (operator 26/11 c162dd24, 18/12: never two in one mail to a provider, both could be banned).
 * A company is named by its name (`fixed` plus each program's `company`, without its parenthetical) or by an id (GUID: subscription,
 * tenant) found in that company's programs only. Mail 18/12 to Microsoft named both Azure subscriptions by id, not by name.
 */
export function companiesNamed(text: string, programs: NousProgram[], fixed: string[] = []): string[] {
  const names = new Map<string, string>();
  for (const name of [...fixed, ...programs.map((program) => program.company ?? "")]) {
    const company = name.replace(/\(.*?\)/g, "").trim().toUpperCase();
    if (company) names.set(company, company);
  }
  const owners = new Map<string, Set<string>>();
  for (const program of programs) {
    const company = program.company?.replace(/\(.*?\)/g, "").trim().toUpperCase();
    if (!company) continue;
    for (const id of JSON.stringify(program).toLowerCase().match(GUID) ?? []) owners.set(id, (owners.get(id) ?? new Set()).add(company));
  }
  const named = new Set([...names.keys()].filter((company) => new RegExp(`(?<![\\w-])${escape(company)}(?![\\w-])`, "i").test(text)));
  for (const id of text.toLowerCase().match(GUID) ?? []) {
    const by = owners.get(id);
    if (by?.size === 1) named.add([...by][0]!);
  }
  return [...named];
}
