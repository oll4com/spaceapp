import { rankByWords } from "./retrieval.js";

export function missingPaneModel(modelId: string, models: Array<{ id: string }>) {
  const runtime = /^claude-/i.test(modelId) ? "Claude Code" : /^gpt-|^o[1-9](?:-|$)/i.test(modelId) ? "Codex"
    : /^gemini-/i.test(modelId) ? "Gemini" : "CLI whose catalogue lists it";
  // A refusal names the ids this CLI lists that share the asked id's words, so the next call can take one of them.
  const words = (id: string) => id.replace(/[^a-z0-9]+/gi, " ");
  const near = rankByWords(models, (model) => words(model.id), words(modelId)).map(({ doc }) => doc.id);
  return `This CLI cannot list ${modelId}; open a ${runtime} pane. Nothing changed or queued.`
    + (near.length ? ` Its catalogue's ids sharing those words: ${near.join(", ")}.` : "");
}
