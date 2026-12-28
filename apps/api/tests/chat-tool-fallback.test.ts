import { describe, expect, it, vi } from "vitest";
import { createDecisionsService } from "../src/decisions-service.js";

describe("Chat tool fallback without a classifier", () => {
  it.each(["Ψάξε τρεις προμηθευτές και σύγκρινε τιμές", "βρες μου πλιροφοριες για αυτο", "κάνε research και φτιάξε πίνακα", "Find the cheapest flight to Athens", "What is 2 + 2?"])("preserves the selected authorized surface for %s", async prompt => {
    const fetch = vi.fn(); const readFileImpl = vi.fn(async () => "");
    const service = createDecisionsService({ enabled: false, fetch, readFileImpl });
    const selected = ["browser:navigate", "mcp:playwright:screenshot", "memory:search"];
    const result = await service.evaluateToolSurface(prompt, selected);
    expect(result).toMatchObject({ available: false, needsBrowser: true, filteredTools: selected, degraded: true });
    expect(fetch).not.toHaveBeenCalled();
    expect(readFileImpl).not.toHaveBeenCalled();
  });
  it("counts a public install's /opt/spaceapp as production when the classifier is off (review F18: the export cannot rewrite the escaped /opt/spaceapp)", async () => {
    const service = createDecisionsService({ enabled: false });
    expect((await service.evaluateDestructive("rm -r", "/opt/spaceapp/var/data")).touchesProduction).toBe(true);
    expect((await service.evaluateDestructive("rm -r", "/opt/spaceapp/var/data")).touchesProduction).toBe(true);
    expect((await service.evaluateDestructive("ls", "/tmp/scratch")).touchesProduction).toBe(false);
  });
  it("does not add unselected browser tools", async () => {
    const service = createDecisionsService({ enabled: false });
    expect((await service.evaluateToolSurface("Κάνε έρευνα", ["memory:search"])).filteredTools).toEqual(["memory:search"]);
  });
});
