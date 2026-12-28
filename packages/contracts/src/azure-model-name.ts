/** Old catalogs put billing on each model; only this legacy suffix belongs to the account card. */
const AZURE_CREDIT_SUFFIX = "(Azure credits)";
export const withoutAzureCreditSuffix = (text: string) => {
  const name = text.trim();
  return name.endsWith(AZURE_CREDIT_SUFFIX) ? name.slice(0, -AZURE_CREDIT_SUFFIX.length).trim() : name;
};

export function azureModelName(id: string, displayName?: unknown) {
  const name = (typeof displayName === "string" ? withoutAzureCreditSuffix(displayName) : "") || id;
  if (name !== id || !/^gpt-\d/i.test(id)) return name;
  const [family, ...parts] = id.slice(4).split("-");
  return [`GPT-${family}`, ...parts.map(p => p.charAt(0).toUpperCase() + p.slice(1))].join(" ");
}

export function azureModelOptions<T extends {id: string; displayName: string; description?: string}>(models: T[]): T[] {
  const byId = new Map<string, T>();
  const names = new Set<string>(), ambiguous = new Set<string>();
  for (const model of models) {
    if (byId.has(model.id)) continue;
    const displayName = azureModelName(model.id, model.displayName);
    const key = displayName.toLowerCase();
    if (names.has(key)) ambiguous.add(key);
    names.add(key);
    byId.set(model.id, { ...model, displayName,
      ...(model.description ? { description: withoutAzureCreditSuffix(model.description) } : {}) });
  }
  // Distinct deployment aliases may intentionally carry the same friendly name; retain both routable IDs.
  return [...byId.values()].map(model => ambiguous.has(model.displayName.toLowerCase()) ? {...model, displayName: model.id} : model);
}
