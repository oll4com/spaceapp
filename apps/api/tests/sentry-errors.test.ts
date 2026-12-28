import Fastify from "fastify";
import { afterEach, expect, it, vi } from "vitest";
import { SpaceConflictError } from "@space/runtime";
import { captureSentryException } from "@space/contracts/sentry-node";
import { GmailMailboxError } from "../src/job-apply/gmail-mailbox.js";
import { internalErrorText, registerApiErrorHandler } from "../src/api-error-handler.js";
vi.mock("@space/contracts/sentry-node", () => ({ captureSentryException: vi.fn() }));
afterEach(() => vi.clearAllMocks());

it("reports unexpected API errors with isolated W3C ids, excludes request content and leaves client errors alone", async () => {
  const app = Fastify();
  registerApiErrorHandler(app);
  app.get("/failure", async () => { throw new Error("private message"); });
  app.get("/bad-request", async () => { throw Object.assign(new Error("bad input"), { statusCode: 400 }); });
  try {
    const [first, second] = await Promise.all([
      app.inject({ url: "/failure?prompt=private", headers: { authorization: "Bearer private", traceparent: "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01" } }),
      app.inject({ url: "/failure" })
    ]);
    expect(first.statusCode).toBe(500);
    expect(second.statusCode).toBe(500);
    expect(first.body).not.toContain("private message");
    const calls = vi.mocked(captureSentryException).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]![1]).toEqual({ trace_id: "0123456789abcdef0123456789abcdef", span_id: expect.stringMatching(/^[a-f0-9]{16}$/) });
    expect(calls[1]![1]!.trace_id).not.toBe(calls[0]![1]!.trace_id);
    expect(JSON.stringify(calls.map((call) => call[1]))).not.toContain("private");
    expect((await app.inject({ url: "/bad-request" })).statusCode).toBe(400);
    expect(captureSentryException).toHaveBeenCalledTimes(2);
  } finally { await app.close(); }
});

it("keeps a 500's cause for the in-process caller only, first line and redacted (Daily Nous errors 14/11, copilot_control)", async () => {
  const app = Fastify();
  registerApiErrorHandler(app);
  app.post("/session", async () => { throw new TypeError("host said token=abcd1234efgh\nstack line"); }); // gitleaks:allow
  try {
    const response = await app.inject({ method: "POST", url: "/session" });
    expect(response.json().error.message).toBe("The request could not be completed.");
    expect(internalErrorText("POST", "/session?x=1", response)).toBe("NOT CONFIRMED POST /session: TypeError: host said token=[REDACTED]. It may have run in part: read the pane before repeating it.");
    expect(internalErrorText("GET", "/missing", await app.inject({ url: "/missing" }))).toBeNull();
  } finally { await app.close(); }
});

it("leaves a client that closed during the answer out of Sentry, but not the same error while the client waits (SPACEAPP-API-25)", async () => {
  const app = Fastify();
  registerApiErrorHandler(app);
  const prematureClose = () => Object.assign(new Error("Premature close"), { code: "ERR_STREAM_PREMATURE_CLOSE" });
  app.get("/left", async (request) => { request.raw.destroy(); throw prematureClose(); });
  app.get("/waiting", async () => { throw prematureClose(); });
  try {
    await app.inject({ url: "/left" }).catch(() => undefined);
    expect(captureSentryException).not.toHaveBeenCalled();
    expect((await app.inject({ url: "/waiting" })).statusCode).toBe(500);
    expect(captureSentryException).toHaveBeenCalledTimes(1);
  } finally { await app.close(); }
});

it("answers a Gmail rate limit as 429 with its wait, and any other Gmail refusal as the conflict it was", async () => {
  const app = Fastify();
  registerApiErrorHandler(app);
  const refused = (cause: GmailMailboxError) => async () => { throw Object.assign(new SpaceConflictError(`me@mail.example: ${cause.message}`), { cause }); };
  app.get("/limited", refused(new GmailMailboxError(403, "Try later", true, 6_200)));
  app.get("/scope", refused(new GmailMailboxError(403, "Gmail rate limit settings need full access")));
  try {
    const limited = await app.inject({ url: "/limited" });
    expect([limited.statusCode, limited.json().error]).toMatchObject([429, { code: "GMAIL_RATE_LIMITED", message: "me@mail.example: Try later", details: { retryAfterSeconds: 7 } }]);
    const scope = await app.inject({ url: "/scope" });
    expect([scope.statusCode, scope.json().error.code]).toEqual([409, "CONFLICT"]);
  } finally { await app.close(); }
});
