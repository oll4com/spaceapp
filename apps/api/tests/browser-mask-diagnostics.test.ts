import { describe, expect, it } from "vitest";
import { captureMaskedScreenshot, VAULT_MASK_APPLY, VAULT_MASK_REMOVE } from "../src/browser-sessions.js";

const PRIVATE = "synthetic-private-page-value";

function fixture(options: { evaluation?: unknown; failAt?: string; child?: boolean; navigate?: boolean } = {}) {
  const calls: Array<{ method: string; params: Record<string, unknown>; sessionId?: string }> = [];
  let trees = 0;
  const send = async <T,>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> => {
    calls.push({ method, params, sessionId });
    if (method === "Page.getFrameTree") {
      trees += 1;
      return { frameTree: { frame: { id: sessionId === "child-session" ? "child" : options.navigate && trees > 1 ? "new-top" : "top" } } } as T;
    }
    if (method === "Target.getTargets") return { targetInfos: options.child ? [{ type: "iframe", targetId: "child", parentFrameId: "top" }] : [] } as T;
    if (method === "Target.attachToTarget") return { sessionId: "child-session" } as T;
    const failingFrame = !options.child || sessionId === "child-session";
    if (failingFrame && (method === options.failAt) && (method !== "Runtime.evaluate" || params.expression === VAULT_MASK_APPLY)) throw new Error(PRIVATE);
    if (method === "Page.createIsolatedWorld") return { executionContextId: sessionId === "child-session" ? 2 : 1 } as T;
    if (method === "Runtime.evaluate" && params.expression === VAULT_MASK_APPLY) return (failingFrame ? options.evaluation : { result: { value: true } }) as T;
    if (method === "Page.captureScreenshot") throw new Error("Unexpected screenshot capture");
    return {} as T;
  };
  return { calls, send };
}

describe("masked screenshot safe diagnostics", () => {
  it.each([
    { evaluation: { result: { value: false } }, code: "MASK_REJECTED" },
    { evaluation: {}, code: "MASK_UNCONFIRMED" },
    { evaluation: null, code: "MASK_UNCONFIRMED" },
    { evaluation: undefined, code: "MASK_UNCONFIRMED" },
    { evaluation: { result: { value: 1 } }, code: "MASK_UNCONFIRMED" },
    { evaluation: { result: { value: PRIVATE } }, code: "MASK_UNCONFIRMED" },
    { evaluation: { result: { value: { secret: PRIVATE } } }, code: "MASK_UNCONFIRMED" },
    { evaluation: { exceptionDetails: { text: PRIVATE, exception: { description: PRIVATE } } }, code: "MASK_SCRIPT_EXCEPTION" },
    { evaluation: { result: { value: true }, exceptionDetails: { text: PRIVATE } }, code: "MASK_SCRIPT_EXCEPTION" },
    { failAt: "Page.createIsolatedWorld", code: "ISOLATED_WORLD_FAILED" },
    { failAt: "Runtime.evaluate", code: "MASK_EVALUATION_FAILED" }
  ])("refuses capture with $code and no page values", async ({ code, ...options }) => {
    const page = fixture(options);
    await expect(captureMaskedScreenshot(page.send)).rejects.toMatchObject({ message: `The masked screenshot could not mask the page: ${code} (TOP_FRAME).` });
    expect(page.calls.filter(({ method }) => method === "Page.captureScreenshot")).toHaveLength(0);
    expect(page.calls.filter(({ method }) => method === "Page.createIsolatedWorld")).toHaveLength(1);
    if (options.failAt !== "Page.createIsolatedWorld") expect(page.calls.at(-1)?.params.expression).toBe(VAULT_MASK_REMOVE);
  });

  it("refuses an unconfirmed cross-process frame and removes masks and attachments", async () => {
    const page = fixture({ child: true, evaluation: { result: { value: false }, exceptionDetails: { text: PRIVATE } } });
    await expect(captureMaskedScreenshot((method, params) => page.send(method, params, "top-session"), { cdp: page, sessionId: "top-session" }))
      .rejects.toThrow("The masked screenshot could not mask the page: MASK_SCRIPT_EXCEPTION (CHILD_FRAME).");
    expect(page.calls.filter(({ method }) => method === "Page.captureScreenshot")).toHaveLength(0);
    expect(page.calls.filter(({ params }) => params.expression === VAULT_MASK_REMOVE)).toHaveLength(2);
    expect(page.calls.at(-1)).toMatchObject({ method: "Target.detachFromTarget", params: { sessionId: "child-session" } });
  });

  it("keeps frame replacement retries bounded and never captures while masking is unconfirmed", async () => {
    const page = fixture({ navigate: true, evaluation: { result: { value: false } } });
    await expect(captureMaskedScreenshot(page.send)).rejects.toThrow("MASK_REJECTED (TOP_FRAME)");
    expect(page.calls.filter(({ method }) => method === "Page.createIsolatedWorld")).toHaveLength(2);
    expect(page.calls.filter(({ method }) => method === "Page.captureScreenshot")).toHaveLength(0);
    expect(page.calls.filter(({ params }) => params.expression === VAULT_MASK_REMOVE)).toHaveLength(2);
  });
});
