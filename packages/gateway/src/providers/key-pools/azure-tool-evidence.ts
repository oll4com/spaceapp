import { hashKey } from "../../proxy-util.js";

type Fields = Record<string, unknown>;
const fields = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Fields : null;
const azureRequestId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function azureModelField(value: unknown): string | null {
  const model = fields(value)?.model;
  return typeof model === "string" && /^[a-z0-9][a-z0-9._:-]*$/i.test(model) ? model : null;
}

// A thread can have concurrent requests. Only the completed response that issued the call can identify its model.
export class AzureToolEvidence {
  private readonly calls = new Set<string>();
  private readonly resource: string | undefined;
  private readonly upstreamRequestId: string | null;
  private completed = false;
  private invalid = false;
  private responseId?: string;
  private model: string | null = null;

  constructor(private readonly threadHash: string, upstream: Response) {
    if (!upstream.redirected) this.resource = /^https:\/\/([a-z0-9-]+)\.openai\.azure\.com\//i.exec(upstream.url)?.[1]?.toLowerCase();
    const id = upstream.headers.get("apim-request-id");
    this.upstreamRequestId = id && azureRequestId.test(id) ? id.toLowerCase() : null;
  }

  private item(value: unknown) {
    const item = fields(value);
    if (item?.type !== "function_call" && item?.type !== "custom_tool_call" && item?.type !== "shell_call") return;
    if (typeof item.call_id === "string" && /^call_[\w-]+$/.test(item.call_id)) {
      this.calls.add(hashKey(JSON.stringify([this.threadHash, item.call_id])));
    }
  }

  event(value: unknown) {
    const event = fields(value);
    const response = fields(event?.response);
    if (typeof response?.id === "string") {
      this.responseId ??= response.id;
      if (this.responseId !== response.id) this.invalid = true;
    }
    if (event?.type === "response.output_item.done" && !this.completed) this.item(event.item);
    if (event?.type === "response.completed") this.complete(response, true);
    if (event?.error || response?.error || event?.type === "error" || event?.type === "response.failed" || event?.type === "response.incomplete") this.invalid = true;
  }

  complete(value: unknown, terminalEvent = false) {
    const response = fields(value);
    if (this.completed || !response || response.error || (response.status ?? (terminalEvent ? "completed" : null)) !== "completed") {
      this.invalid = true;
      return;
    }
    this.completed = true;
    this.model = azureModelField(response);
    // Some streams omit output on completion. When present, it supersedes the individual item events.
    if (Array.isArray(response.output)) {
      this.calls.clear();
      for (const item of response.output) this.item(item);
    }
  }

  logFields() {
    if (!this.completed || this.invalid || !this.calls.size || !this.resource) return;
    return { azureResourceName: this.resource, azureToolCallHashes: [...this.calls], azureResponseModel: this.model,
      upstreamRequestId: this.upstreamRequestId };
  }
}
