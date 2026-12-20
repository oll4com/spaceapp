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

const order = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const rank = (effort: string) => order.indexOf(effort);

/** The reasoning object with an effort the model refuses mapped to its closest level; the same object when it fits. */
function fitEffort(reasoning: unknown, supported: string[]) {
  const effort = (reasoning as Record<string, unknown> | null | undefined)?.effort;
  if (typeof effort !== 'string' || supported.includes(effort)) return reasoning;
  // An unsupported effort becomes the model's closest level; one with no known order is left to the model's default.
  const known = supported.filter(level => rank(level) >= 0);
  const closest = rank(effort) < 0 ? undefined
    : known.reduce<string | undefined>((best, level) => best && Math.abs(rank(best) - rank(effort)) <= Math.abs(rank(level) - rank(effort)) ? best : level, undefined);
  const { effort: _dropped, ...rest } = reasoning as Record<string, unknown>;
  return closest ? { ...rest, effort: closest } : rest;
}

/** Codex sends a reasoning object even for models with no reasoning control; OpenCode sends effort 'none' that gpt-6.2-astra refuses (10/12). */
export function azureResponsesBody(body: Record<string, unknown>, supported?: string[]) {
  if (!supported) return body;
  if (!supported.length) {
    if (!Object.hasOwn(body, 'reasoning')) return body;
    const { reasoning: _dropped, ...rest } = body;
    return rest;
  }
  let copy = body;
  const reasoning = fitEffort(body.reasoning, supported);
  if (reasoning !== body.reasoning) copy = { ...copy, reasoning };
  // OpenCode replays each effort change as a configuration_update input item, which Azure checks too (input[N].reasoning.effort, 9/12).
  if (Array.isArray(body.input)) {
    const input = body.input.map((item: Record<string, unknown> | null) => {
      if (item?.type !== 'configuration_update') return item;
      const fitted = fitEffort(item.reasoning, supported);
      return fitted === item.reasoning ? item : { ...item, reasoning: fitted };
    });
    if (input.some((item, i) => item !== (body.input as unknown[])[i])) copy = { ...copy, input };
  }
  return copy;
}

/** Drops custom tools inherited in input.additional_tools from a forked thread when body.tools omits them (e.g. ChatGPT exec -> Azure). */
export function withoutForkedCustomTools(body: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(body.input) || !Array.isArray(body.tools) || !body.tools.length) return body;
  const declared = new Set<string>();
  const recordCustom = (tools: unknown) => {
    if (!Array.isArray(tools)) return;
    for (const tool of tools as Array<Record<string, unknown> | null>) {
      if (tool?.type === 'custom' && typeof tool.name === 'string') declared.add(tool.name);
      else if (tool?.type === 'namespace') recordCustom(tool.tools);
    }
  };
  recordCustom(body.tools);
  const removed = new Set<string>();
  const stripList = (tools: unknown[]): unknown[] => tools.flatMap((entry) => {
    const tool = entry as Record<string, unknown> | null;
    if (tool?.type === 'custom' && typeof tool.name === 'string' && !declared.has(tool.name)) {
      removed.add(tool.name);
      return [];
    }
    if (tool?.type === 'namespace' && Array.isArray(tool.tools)) {
      const children = stripList(tool.tools);
      return children.length ? [{ ...tool, tools: children }] : [];
    }
    return [entry];
  });
  const input: unknown[] = [];
  let insertAt: number | null = null;
  for (const raw of body.input) {
    const item = raw as Record<string, unknown> | null;
    if (item?.type === 'additional_tools' && Array.isArray(item.tools)) {
      const before = removed.size;
      const tools = stripList(item.tools);
      if (removed.size > before) {
        if (tools.length) input.push({ ...item, tools });
        if (insertAt === null) insertAt = input.length;
        continue;
      }
    }
    if (insertAt !== null && insertAt === input.length && item?.type === 'message' && item.role === 'developer') {
      input.push(raw);
      insertAt = input.length;
      continue;
    }
    input.push(raw);
  }
  if (!removed.size) return body;
  input.splice(insertAt ?? input.length, 0, {
    type: 'message',
    role: 'developer',
    content: [{ type: 'input_text', text: `The following custom tools from an earlier provider are unavailable in this session: ${[...removed].join(', ')}. Use the currently declared tools instead.` }]
  });
  return { ...body, input };
}

/** The same deployment name can point to a different model after a redeploy. */
export function azureVerifiedCapability(row: Record<string, unknown>, probe?: AzureCodexCapability) {
  if (!probe || probe.model !== (row.model ?? row.id) || (probe.version !== undefined && probe.version !== row.version)) return;
  return probe.efforts;
}

export function azureCodexCatalog(deployments: Record<string, unknown>[], observed: (slug: string) => string[] | 'unsupported' | undefined) {
  return deployments.flatMap(({ id }, priority) => {
    if (typeof id !== 'string') return [];
    const capability = observed(id) ?? [];
    if (capability === 'unsupported') return [];
    return [azureCodexRow(id, priority, capability)];
  });
}

export type AzureCodexCapability = { model: string; version?: string; efforts: string[] };

export function azureDeploymentIdentity(row: Record<string, unknown>) {
  return typeof row.model === 'string' ? { model:row.model, version:typeof row.version === 'string' ? row.version : undefined } : null;
}

/** Price-feed flags are not a complete list; a probe for another version or alias is not evidence either. */
export function azurePickerEfforts(row: { model: string; version?: string; observed?: string[] | 'unsupported'; metadata: { reasoning?: boolean; efforts: string[] } }, probe?: AzureCodexCapability) {
  if (row.observed === 'unsupported') return [];
  const verified = probe && row.model === probe.model && (probe.version === undefined || row.version === probe.version) ? probe.efforts : undefined;
  if (verified?.length === 0) return [];
  return row.observed ?? verified ?? (row.metadata.reasoning === false ? [] : row.metadata.efforts);
}

export function azureCodexRow(id: string, priority: number, efforts: string[]) {
  const position = (effort: string) => rank(effort) < 0 ? order.length : rank(effort);
  const capability = [...new Set(efforts)].sort((a, b) => position(a) - position(b));
  return { slug: id, display_name: id, description: 'Azure OpenAI deployment',
      default_reasoning_level: capability.includes('medium') ? 'medium' : capability[0] ?? null,
      supported_reasoning_levels: capability.map(effort => ({ effort, description: effort })),
      shell_type: 'shell_command', visibility: 'list', supported_in_api: true, priority,
      support_verbosity: false, truncation_policy: { mode: 'tokens', limit: 10_000 }, experimental_supported_tools: [],
      base_instructions: 'You are Codex, a coding assistant working with the user in a shared workspace.', use_responses_lite: false };
}
