import { normalizeMailAddress, type MailContactInput } from "@space/contracts";

// Contacts from a CSV file, pasted text or explicit rows. Nothing here touches the network; every address is normalized, and the caller
// counts what was refused. A CSV needs an address column (email, e-mail, mail, address, διεύθυνση) or a column that holds addresses;
// a name column (name, όνομα, first/last name) fills the name, every other column becomes an attribute.

export interface ParsedContacts { contacts: MailContactInput[]; invalid: number; duplicates: number }

/** RFC 4180 rows: quoted fields with doubled quotes and line breaks; the delimiter (comma, semicolon or tab) from the first line. */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [",", ";", "\t"].map((candidate) => [candidate, firstLine.split(candidate).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = []; let field = ""; let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === "\"" && text[index + 1] === "\"") { field += "\""; index++; } else if (char === "\"") quoted = false; else field += char;
    } else if (char === "\"" && field === "") quoted = true;
    else if (char === delimiter) { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      row.push(field); field = "";
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some((cell) => cell.trim())) rows.push(row);
  return rows;
}

/** The CSV columns the caller names by their exact header (Φ3 (10): no header word decides); the address column is otherwise found by its contents. */
export interface CsvColumns { address?: string; name?: string; firstName?: string; lastName?: string }
const attributeKey = (header: string) => header.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/[^A-Za-z0-9]+(.)?/g, (_, next: string | undefined) => (next ?? "").toUpperCase())
  .replace(/^[^A-Za-z]+/, "").replace(/^[A-Z]/, (first) => first.toLowerCase()).slice(0, 40);

function collect(entries: Array<{ address: string; name: string; attributes: Record<string, string> }>): ParsedContacts {
  const seen = new Map<string, MailContactInput>();
  let invalid = 0; let duplicates = 0;
  for (const entry of entries) {
    const address = normalizeMailAddress(entry.address);
    if (!address) { invalid++; continue; }
    if (seen.has(address)) { duplicates++; continue; }
    seen.set(address, { address, name: entry.name.trim().slice(0, 200), attributes: entry.attributes });
  }
  const contacts = [...seen.values()];
  return { contacts, invalid, duplicates };
}

export function contactsFromCsv(text: string, columns: CsvColumns = {}): ParsedContacts {
  const rows = parseCsv(text);
  if (!rows.length) return { contacts: [], invalid: 0, duplicates: 0 };
  const headers = rows[0]!.map((cell) => cell.trim());
  const named = (header: string | undefined) => {
    if (header === undefined) return -1;
    const index = headers.indexOf(header.trim());
    if (index < 0) throw new Error(`No column "${header}" in the CSV's first row: ${headers.join(", ")}.`);
    return index;
  };
  // Without a named one, the address column is the one with the most cells that are addresses.
  const counts = headers.map((_, index) => rows.filter((row) => normalizeMailAddress(row[index] ?? "")).length);
  const best = Math.max(...counts);
  const addressColumn = columns.address !== undefined ? named(columns.address) : best > 0 ? counts.indexOf(best) : -1;
  if (addressColumn < 0) throw new Error("No e-mail column found: put the addresses in a column of their own, or name it in columns.address.");
  const hasHeader = !normalizeMailAddress(headers[addressColumn] ?? "");
  const nameColumn = named(columns.name), firstColumn = named(columns.firstName), lastColumn = named(columns.lastName);
  const used = new Set([addressColumn, nameColumn, firstColumn, lastColumn]);
  const attributeColumns = hasHeader ? headers.map((header, index) => [index, attributeKey(header)] as const).filter(([index, key]) => !used.has(index) && key) : [];
  return collect((hasHeader ? rows.slice(1) : rows).map((row) => {
    const name = nameColumn >= 0 ? row[nameColumn] ?? "" : [firstColumn >= 0 ? row[firstColumn] : "", lastColumn >= 0 ? row[lastColumn] : ""].filter(Boolean).join(" ");
    const attributes = Object.fromEntries(attributeColumns.map(([index, key]) => [key, (row[index] ?? "").trim()]).filter(([, value]) => value));
    return { address: row[addressColumn] ?? "", name, attributes };
  }));
}

/** Every address in free text; `Name <address>` keeps the name. */
export function contactsFromText(text: string): ParsedContacts {
  const entries: Array<{ address: string; name: string; attributes: Record<string, string> }> = [];
  for (const match of text.matchAll(/(?:"?([^"<>,;\n]{1,120}?)"?\s*<)?([^\s<>,;:"'()[\]]+@[^\s<>,;:"'()[\]]+)>?/g)) {
    entries.push({ address: match[2]!.replace(/[.]+$/, ""), name: match[1]?.trim() ?? "", attributes: {} });
  }
  return collect(entries);
}

export function contactsFromRows(rows: Array<{ address: string; name?: string; attributes?: Record<string, string> }>): ParsedContacts {
  return collect(rows.map((row) => ({ address: row.address, name: row.name ?? "", attributes: row.attributes ?? {} })));
}
