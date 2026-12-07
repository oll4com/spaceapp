import { describe, expect, it } from "vitest";
import {
  assertDevInstanceIsolated,
  devInstanceIsolationProblems,
  instanceBackgroundJobEnabled,
  instanceBackgroundJobs,
  resolveSpaceInstance,
  sessionCookieNameFor
} from "../src/index.js";

const isolatedDevEnv = {
  SPACE_INSTANCE: "dev",
  SPACE_DATABASE_URL: "postgres://space:secret@127.0.0.1:54329/space_dev",
  SPACE_TEMPORAL_NAMESPACE: "space-dev",
  SPACE_TEMPORAL_TASK_QUEUE: "space-dev-agent-turns",
  SPACE_API_PORT: "4941",
  SPACE_CLI_HOST_SOCKET: "/run/space-dev-pane-host/pane-host.sock",
  SPACE_INSTALL_ROOT: "/opt/spaceapp-dev"
};

describe("space instance", () => {
  it("treats a missing or explicit stable value as stable and rejects anything else", () => {
    expect(resolveSpaceInstance({})).toBe("stable");
    expect(resolveSpaceInstance({ SPACE_INSTANCE: " stable " })).toBe("stable");
    expect(resolveSpaceInstance({ SPACE_INSTANCE: "dev" })).toBe("dev");
    expect(() => resolveSpaceInstance({ SPACE_INSTANCE: "prod" })).toThrow(/stable" or "dev/);
  });

  it("keeps the stable cookie name and gives dev its own", () => {
    expect(sessionCookieNameFor("stable")).toBe("space_session");
    expect(sessionCookieNameFor("dev")).toBe("space_session_dev");
  });

  it("has no per-issue GitHub card job: the space-agent label watch is the one GitHub trigger (operator 4/12, goal e803a663)", () => {
    expect(instanceBackgroundJobs).not.toContain("github-issue-notify");
  });

  it("runs every background job on stable and none on dev unless listed", () => {
    for (const job of instanceBackgroundJobs) {
      expect(instanceBackgroundJobEnabled({}, job)).toBe(true);
      expect(instanceBackgroundJobEnabled({ SPACE_INSTANCE: "dev" }, job)).toBe(false);
    }
    const env = { SPACE_INSTANCE: "dev", SPACE_INSTANCE_ENABLED_JOBS: " dot-schedules ,streaming-bot" };
    expect(instanceBackgroundJobEnabled(env, "dot-schedules")).toBe(true);
    expect(instanceBackgroundJobEnabled(env, "streaming-bot")).toBe(true);
    expect(instanceBackgroundJobEnabled(env, "telegram-bridge")).toBe(false);
    // A stable-mode clone turns single jobs off (spaceapp-hz's copied mail campaigns), and a listed job stays off on dev too.
    const clone = { SPACE_INSTANCE_DISABLED_JOBS: "mail-campaign-sender, mail-campaign-health" };
    expect(instanceBackgroundJobEnabled(clone, "mail-campaign-sender")).toBe(false);
    expect(instanceBackgroundJobEnabled(clone, "mail-campaign-health")).toBe(false);
    expect(instanceBackgroundJobEnabled(clone, "nous")).toBe(true);
    expect(instanceBackgroundJobEnabled({ ...env, SPACE_INSTANCE_DISABLED_JOBS: "streaming-bot" }, "streaming-bot")).toBe(false);
  });

  it("never runs the Space Gateway down card on a self-hosted install, which has no gateway (1.2.0 lab 2/11: a false card held Nous's goal)", () => {
    expect(instanceBackgroundJobEnabled({ SPACE_PUBLIC_DISTRIBUTION: "true" }, "gateway-down-notify")).toBe(false);
    // Nor the priority-pane push to the gateway it does not have (1.2.0 c13 lab 9/11: "Space Gateway answered 503" in its log).
    expect(instanceBackgroundJobEnabled({ SPACE_PUBLIC_DISTRIBUTION: "true" }, "gateway-priority-panes")).toBe(false);
    expect(instanceBackgroundJobEnabled({}, "gateway-priority-panes")).toBe(true);
    expect(instanceBackgroundJobEnabled({ SPACE_PUBLIC_DISTRIBUTION: "true" }, "nous")).toBe(true);
  });

  it("never blocks the stable instance", () => {
    expect(devInstanceIsolationProblems({}, "api")).toEqual([]);
    expect(assertDevInstanceIsolated({ SPACE_DATABASE_URL: "postgres://x@h/space" }, "worker")).toBe("stable");
  });

  it("accepts a fully isolated dev api and worker", () => {
    expect(devInstanceIsolationProblems(isolatedDevEnv, "api")).toEqual([]);
    expect(devInstanceIsolationProblems(isolatedDevEnv, "worker")).toEqual([]);
    expect(assertDevInstanceIsolated(isolatedDevEnv, "api")).toBe("dev");
  });

  it("refuses a dev process that would fall back to stable data or hosts", () => {
    expect(devInstanceIsolationProblems({ SPACE_INSTANCE: "dev" }, "api")).toHaveLength(6);
    const problems = devInstanceIsolationProblems({
      ...isolatedDevEnv,
      SPACE_DATABASE_URL: "postgres://space:secret@127.0.0.1:54329/space",
      SPACE_TEMPORAL_NAMESPACE: "default",
      SPACE_TEMPORAL_TASK_QUEUE: "space-agent-turns",
      SPACE_API_PORT: "4910",
      SPACE_CLI_HOST_SOCKET: "/run/space-codex-pane-host/pane-host.sock",
      SPACE_CLI_ROOT_ENABLED: "true",
      SPACE_CLI_ADMIN_HOST_SOCKET: "/run/space-admin-pane-host/pane-host.sock",
      SPACE_BROWSER_HOST_TRANSPORT: "unix",
      SPACE_INSTALL_ROOT: "/opt/spaceapp"
    }, "api");
    expect(problems.join("\n")).toMatch(/stable database "space"/);
    expect(problems).toHaveLength(9);
    expect(() => assertDevInstanceIsolated({ ...isolatedDevEnv, SPACE_API_PORT: "4910" }, "worker"))
      .toThrow(/Refusing to start the dev worker: SPACE_API_PORT/);
  });

  it("does not require pane host settings from the worker", () => {
    const { SPACE_CLI_HOST_SOCKET: _socket, SPACE_INSTALL_ROOT: _root, ...workerEnv } = isolatedDevEnv;
    expect(devInstanceIsolationProblems(workerEnv, "worker")).toEqual([]);
  });
});
