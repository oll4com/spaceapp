// Responses validation enumerates these per underlying model, not per deployment name (verified 2026-12-10).
const levels = new Map<string, string[]>();
for (const [models, efforts] of [
  ['gpt-4o gpt-4.1 gpt-4.1-mini gpt-4.1-nano', ''],
  ['gpt-5 gpt-5-mini gpt-5-nano', 'minimal low medium high'],
  ['gpt-5.1', 'none low medium high'],
  ['gpt-5.2 gpt-5.3-codex gpt-5.4 gpt-5.4-mini gpt-5.4-nano gpt-5.5', 'none low medium high xhigh'],
  ['gpt-5.6-luna gpt-5.6-sol gpt-5.6-terra gpt-6-luna gpt-6-sol gpt-6.1-terra', 'none low medium high xhigh max'],
  ['gpt-6-astra gpt-6.1-sol gpt-6.2-astra gpt-6.2-sol', 'low medium high xhigh max'],
  ['gpt-5.4-pro', 'medium high xhigh'], ['gpt-chat-latest', 'medium'],
  ['gpt-5.1-codex-mini', 'low medium high'], ['gpt-5.1-codex-max', 'low medium high xhigh'],
] as const) for (const model of models.split(' ')) levels.set(model, efforts ? efforts.split(' ') : []);

/** A model-specific rejection lists supported efforts; an invalid enum lists API-wide values instead. */
export function azureResponseCapability(error: { code?: unknown; param?: unknown; message?: unknown } | null): string[] | 'unsupported' | undefined {
  if (typeof error?.message !== 'string') return;
  if (error.message === 'The requested operation is unsupported.') return 'unsupported';
  if (error.param !== 'reasoning.effort') return;
  if (error.code === 'unsupported_parameter') return [];
  if (error.code !== 'unsupported_value') return;
  const list = /^Unsupported value: '[\w.-]+' is not supported with the '[^']+' model\. Supported values are: (.+)\.$/.exec(error.message)?.[1];
  if (!list || !/^(?:'[a-zA-Z0-9][\w.-]*'(?:, (?:and )?| and )?)+$/.test(list)) return;
  return [...new Set(Array.from(list.matchAll(/'([^']+)'/g), m => m[1]!))];
}

/** Codex sends a reasoning object even for models with no reasoning control. */
export function azureResponsesBody(body: Record<string, unknown>, deployment: string, observed?: string[]) {
  if ((observed ?? levels.get(deployment))?.length !== 0 || !Object.hasOwn(body, 'reasoning')) return body;
  const copy = { ...body };
  delete copy.reasoning;
  return copy;
}

export function azureCodexCatalog(deployments: Record<string, unknown>[], observed: (slug: string) => string[] | 'unsupported' | undefined) {
  return deployments.flatMap(({ id, model }, priority) => {
    if (typeof id !== 'string') return [];
    const name = typeof model === 'string' ? model : id;
    const capability = observed(id) ?? levels.get(name) ?? (/^gpt-audio(?:-|$)/.test(name) ? 'unsupported' : []);
    if (capability === 'unsupported') return [];
    return [{ slug: id, display_name: id, description: 'Azure OpenAI deployment (Azure credits)',
      default_reasoning_level: capability.includes('medium') ? 'medium' : capability[0] ?? null,
      supported_reasoning_levels: capability.map(effort => ({ effort, description: effort })),
      shell_type: 'shell_command', visibility: 'list', supported_in_api: true, priority,
      support_verbosity: false, truncation_policy: { mode: 'tokens', limit: 10_000 }, experimental_supported_tools: [],
      base_instructions: 'You are Codex, a coding assistant working with the user in a shared workspace.', use_responses_lite: false }];
  });
}
